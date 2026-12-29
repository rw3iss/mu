import { signal } from '@preact/signals';
import { audioEngine } from '@/audio/audio-engine';
import {
	DEFAULT_SUBTITLE_SETTINGS,
	type SubtitleSettings,
} from '@/components/movie/SubtitleAppearance';
import { getActiveVideoElement } from '@/components/player/useVideoEngine';
import { getUiSetting } from '@/hooks/useUiSetting';
import { notifyError, notifyInfo } from './notifications.state';

export interface RecordedSnippet {
	url: string;
	blob: Blob;
	mimeType: string;
	durationSeconds: number;
	movieTitle?: string;
}

export const isRecordingSnippet = signal(false);
/** Elapsed seconds of the in-progress recording. */
export const snippetElapsed = signal(0);
/** The last finished clip, kept until the user discards it (null = none). */
export const recordedSnippet = signal<RecordedSnippet | null>(null);
/** Whether the snippet dialog is showing ("Close for now" hides it, keeps the clip). */
export const snippetDialogOpen = signal(false);
/** Trim range the user set on the stored clip, so reopening keeps it. */
export const snippetTrim = signal<{ start: number; end: number } | null>(null);
/**
 * The record button stays in the player toolbar (dimmed when idle) once the
 * user starts a recording, until they pick "Hide Recording" in the player
 * settings menu. Session-only.
 */
export const snippetToolEnabled = signal(false);

/** Auto-stop ceiling so an in-memory Blob can't balloon unbounded. */
const MAX_SECONDS = 5 * 60;

/**
 * Audio encode bitrate for the snippet + the trim re-encode. The capture path
 * (and the trim's re-encode) would otherwise default to ~128 kbps Opus, which —
 * double-encoded by trimming and fed EQ/Comp-boosted audio — produces audible
 * warble/"blips". 256 kbps is effectively transparent and survives the second
 * pass cleanly.
 */
const RECORD_AUDIO_BPS = 256_000;
/**
 * Cap the video bitrate. Left unset, the browser picks a target from the source
 * resolution that can saturate the (main-thread) encoder on a 1280px capture —
 * and when the encoder falls behind it starves the muxer, which shows up as
 * brief audio dropouts rather than dropped frames. 4 Mbps is ample for a
 * 720p-class snippet.
 */
const RECORD_VIDEO_BPS = 4_000_000;

/**
 * Downscale the captured video to at most this width before encoding. Live
 * software VP8/VP9 encoding of full 1080p starves the player's decode/render,
 * so the source stutters and captureStream records duplicate frames (judder).
 * Encoding a smaller frame is dramatically cheaper and keeps playback smooth.
 * Sources already ≤ this width are captured directly (no canvas).
 */
const MAX_CAPTURE_WIDTH = 1280;
/** Cap the capture frame rate (also bounds encode load). */
const CAPTURE_FPS = 30;

let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];
let timer: ReturnType<typeof setInterval> | null = null;
let startedAt = 0;
let capturedStream: MediaStream | null = null;
/** Stops the downscale draw loop (when capturing through a canvas). */
let canvasDrawStop: (() => void) | null = null;

/** Whether this browser can record the player at all. */
export function snippetSupported(): boolean {
	if (typeof MediaRecorder === 'undefined') return false;
	const v = HTMLVideoElement.prototype as unknown as Record<string, unknown>;
	return typeof v.captureStream === 'function' || typeof v.mozCaptureStream === 'function';
}

function pickMimeType(): string {
	const candidates = [
		// MP4 (H.264 + AAC) first — universally playable, and H.264 encode is
		// typically hardware-accelerated (lightest of all). Absent on some
		// Linux Chromium builds, so WebM remains the fallback.
		'video/mp4;codecs=avc1.42E01E,mp4a.40.2', // H.264 baseline + AAC-LC
		'video/mp4;codecs=avc1.640028,mp4a.40.2', // H.264 high + AAC-LC
		'video/mp4;codecs=h264,aac',
		// NB: bare 'video/mp4' is deliberately NOT in this list. Chromium
		// reports it supported and then fills it with VP9 + OPUS — Opus-in-MP4
		// is legal (ISO 14496-30) but poorly supported, and plays back with
		// stutter in most players even though the stream itself is intact.
		// Falling through to an explicit WebM profile gives a container and
		// codec pair that actually plays.
		// WebM: prefer VP8 over VP9. VP9 *software* encoding is heavy enough to
		// starve the player's decode/render during live capture → the source
		// stutters and captureStream records duplicate frames (judder on fast
		// motion). VP8 encodes far cheaper, keeping playback smooth while
		// recording. VP9 stays as a last resort.
		'video/webm;codecs=vp8,opus',
		'video/webm;codecs=vp9,opus',
		'video/webm',
	];
	for (const c of candidates) {
		if (MediaRecorder.isTypeSupported(c)) return c;
	}
	return 'video/webm';
}

/** File extension for a recorded snippet's MIME type. */
export function snippetExt(mimeType: string): string {
	return mimeType.includes('mp4') ? 'mp4' : 'webm';
}

function captureVideoStream(video: HTMLVideoElement): MediaStream | null {
	const anyVideo = video as unknown as {
		captureStream?: () => MediaStream;
		mozCaptureStream?: () => MediaStream;
	};
	try {
		if (anyVideo.captureStream) return anyVideo.captureStream();
		if (anyVideo.mozCaptureStream) return anyVideo.mozCaptureStream();
	} catch {
		/* tainted / unsupported */
	}
	return null;
}

/** UI setting (Settings → Playback → Developer): burn shown subtitles into snippets. */
export const SNIPPET_BURN_SUBS_KEY = 'dev_snippet_burn_subtitles';

/** The subtitle track the player is showing now, if any. */
function showingTextTrack(video: HTMLVideoElement): TextTrack | null {
	for (let i = 0; i < video.textTracks.length; i++) {
		const t = video.textTracks[i]!;
		if (t.mode === 'showing') return t;
	}
	return null;
}

function hexToRgba(hex: string, alpha: number): string {
	const r = parseInt(hex.slice(1, 3), 16) || 0;
	const g = parseInt(hex.slice(3, 5), 16) || 0;
	const b = parseInt(hex.slice(5, 7), 16) || 0;
	return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Draw the active cues at the bottom of the frame, styled from the user's
 * subtitle appearance settings (same values the `video::cue` CSS uses). The
 * browser sizes cue text at 5% of the video height × the `em` factor.
 */
function drawCues(
	ctx: CanvasRenderingContext2D,
	video: HTMLVideoElement,
	cw: number,
	ch: number,
	s: SubtitleSettings,
): void {
	const track = showingTextTrack(video);
	const cues = track?.activeCues;
	if (!cues || cues.length === 0) return;
	const lines: string[] = [];
	for (let i = 0; i < cues.length; i++) {
		const text = (cues[i] as VTTCue).text ?? '';
		for (const l of text.replace(/<[^>]*>/g, '').split('\n')) {
			const t = l.trim();
			if (t) lines.push(t);
		}
	}
	if (lines.length === 0) return;

	const fontPx = Math.max(10, Math.round(ch * 0.05 * (s.fontSize / 100) * 1.3));
	const lineH = Math.round(fontPx * Math.max(1, s.lineSpacing ?? 1) * 1.15);
	const padX = Math.round(fontPx * 0.3);
	// verticalOffset is in on-screen px; scale it to the canvas.
	const screenH = video.clientHeight || ch;
	const offset = (s.verticalOffset || 0) * (ch / screenH);
	const bottom = ch - Math.round(ch * 0.05) + offset;

	ctx.save();
	ctx.font = `${fontPx}px sans-serif`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	const bg = hexToRgba(s.backgroundColor, s.backgroundOpacity);
	const fg = hexToRgba(s.fontColor, s.textOpacity);
	lines.forEach((line, i) => {
		const y = bottom - (lines.length - i - 0.5) * lineH;
		const w = ctx.measureText(line).width;
		if (s.backgroundOpacity > 0) {
			ctx.shadowColor = 'transparent';
			ctx.fillStyle = bg;
			ctx.fillRect(cw / 2 - w / 2 - padX, y - lineH / 2, w + padX * 2, lineH);
		}
		ctx.shadowColor = s.shadowColor;
		ctx.shadowBlur = Math.max(2, fontPx * 0.08);
		ctx.shadowOffsetX = 1;
		ctx.shadowOffsetY = 1;
		ctx.fillStyle = fg;
		ctx.fillText(line, cw / 2, y);
	});
	ctx.restore();
}

/**
 * Capture the video through a canvas: downscale large sources (much lighter
 * encode) and/or burn the shown subtitles in. Returns null when neither is
 * needed/possible (caller captures the element directly). GPU-accelerated
 * drawImage is cheap; the cue text is a line or two per frame.
 */
function makeCanvasTrack(
	video: HTMLVideoElement,
	burnSubs: boolean,
): { track: MediaStreamTrack; stop: () => void } | null {
	const vw = video.videoWidth;
	const vh = video.videoHeight;
	if (!vw || !vh || (vw <= MAX_CAPTURE_WIDTH && !burnSubs)) return null;
	const scale = Math.min(1, MAX_CAPTURE_WIDTH / vw);
	const subStyle = burnSubs
		? {
				...DEFAULT_SUBTITLE_SETTINGS,
				...getUiSetting('subtitle_appearance', DEFAULT_SUBTITLE_SETTINGS),
			}
		: null;
	const cw = Math.max(2, Math.round((vw * scale) / 2) * 2);
	const ch = Math.max(2, Math.round((vh * scale) / 2) * 2);
	const canvas = document.createElement('canvas');
	canvas.width = cw;
	canvas.height = ch;
	const cctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
	if (!cctx) return null;
	const cap = (
		canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream }
	).captureStream?.(CAPTURE_FPS);
	const track = cap?.getVideoTracks()[0];
	if (!track) return null;
	let stopped = false;
	let raf = 0;
	const draw = () => {
		if (stopped) return;
		try {
			cctx.drawImage(video, 0, 0, cw, ch);
			if (subStyle) drawCues(cctx, video, cw, ch, subStyle);
		} catch {
			/* ignore a transient draw error */
		}
		raf = requestAnimationFrame(draw);
	};
	raf = requestAnimationFrame(draw);
	return {
		track,
		stop: () => {
			stopped = true;
			cancelAnimationFrame(raf);
		},
	};
}

/** Start recording the live player output. */
export function startSnippet(movieTitle?: string): void {
	if (isRecordingSnippet.value) return;
	if (!snippetSupported()) {
		notifyError('Recording is not supported in this browser.');
		return;
	}
	const video = getActiveVideoElement();
	if (!video) {
		notifyError('No video is playing.');
		return;
	}

	const elementStream = captureVideoStream(video);

	// Video: go through a canvas to downscale large sources (so the live encode
	// doesn't stutter playback) and/or to burn in the subtitles shown now
	// (developer option); otherwise capture the element track.
	const burnSubs = getUiSetting(SNIPPET_BURN_SUBS_KEY, false) && showingTextTrack(video) !== null;
	const downscaled = makeCanvasTrack(video, burnSubs);
	canvasDrawStop = downscaled?.stop ?? null;
	const videoTrack = downscaled?.track ?? elementStream?.getVideoTracks()[0];
	if (!videoTrack) {
		notifyError('Could not capture the video.');
		cleanup();
		return;
	}

	// Audio: tap the graph BEFORE the EQ/compressor chain (direct-play path);
	// fall back to the element's own captured audio (HLS/blob: path).
	//
	// Recording post-effects meant the tap hung off a node that gets rebuilt
	// whenever an effect is toggled or a slider moves, and shared the chain's
	// per-block work with the live output while MediaRecorder encodes on the
	// main thread — both audible as tiny gaps in the saved snippet. The live
	// output still plays with effects; only the recording is dry.
	const graphAudio = audioEngine.createRecordingAudioTrack({ preEffects: true });
	const audioTrack = graphAudio ?? elementStream?.getAudioTracks()[0] ?? null;

	const stream = new MediaStream();
	stream.addTrack(videoTrack);
	if (audioTrack) stream.addTrack(audioTrack);
	capturedStream = stream;

	const mimeType = pickMimeType();
	try {
		recorder = new MediaRecorder(stream, {
			mimeType,
			audioBitsPerSecond: RECORD_AUDIO_BPS,
			videoBitsPerSecond: RECORD_VIDEO_BPS,
		});
	} catch {
		// Some builds reject audioBitsPerSecond — retry with just the mime.
		try {
			recorder = new MediaRecorder(stream, { mimeType });
		} catch {
			notifyError('Failed to start recording.');
			cleanup();
			return;
		}
	}

	chunks = [];
	recorder.ondataavailable = (e) => {
		if (e.data && e.data.size > 0) chunks.push(e.data);
	};
	recorder.onstop = () => {
		const blob = new Blob(chunks, { type: mimeType });
		const durationSeconds = snippetElapsed.value;
		cleanup();
		if (blob.size === 0) {
			notifyError('Recording was empty.');
			return;
		}
		const prev = recordedSnippet.value;
		if (prev) URL.revokeObjectURL(prev.url);
		snippetTrim.value = null;
		recordedSnippet.value = {
			url: URL.createObjectURL(blob),
			blob,
			mimeType,
			durationSeconds,
			movieTitle,
		};
		snippetDialogOpen.value = true;
	};

	startedAt = Date.now();
	snippetElapsed.value = 0;
	isRecordingSnippet.value = true;
	snippetToolEnabled.value = true;
	// No timeslice. Nothing consumes partial chunks (the elapsed counter is its
	// own interval, and the blob is assembled in onstop), and a slice boundary
	// forces a main-thread dataavailable + Blob allocation every second — the
	// periodic hitch that matches the reported "tiny skips".
	recorder.start();
	timer = setInterval(() => {
		snippetElapsed.value = Math.floor((Date.now() - startedAt) / 1000);
		if (snippetElapsed.value >= MAX_SECONDS) {
			notifyInfo('Recording reached the 5-minute limit.', 4000);
			stopSnippet();
		}
	}, 250);
}

/** Stop the in-progress recording; fires onstop → opens the preview dialog. */
export function stopSnippet(): void {
	if (!recorder || recorder.state === 'inactive') {
		cleanup();
		return;
	}
	try {
		recorder.stop();
	} catch {
		cleanup();
	}
}

function cleanup(): void {
	if (timer) {
		clearInterval(timer);
		timer = null;
	}
	if (canvasDrawStop) {
		canvasDrawStop();
		canvasDrawStop = null;
	}
	audioEngine.stopRecordingTap();
	// Stop only the recording tracks we created references to; the element's
	// own playback tracks are owned by the <video>, so we don't stop those.
	if (capturedStream) {
		for (const t of capturedStream.getTracks()) {
			// Don't kill the live element audio/video — capturedStream tracks
			// are clones/refs; stopping them is safe for captureStream output.
			try {
				t.stop();
			} catch {
				/* ignore */
			}
		}
	}
	capturedStream = null;
	recorder = null;
	isRecordingSnippet.value = false;
}

/** Cancel: close the dialog, delete the stored clip and free its Blob URL. */
export function discardSnippet(): void {
	const s = recordedSnippet.value;
	if (s) URL.revokeObjectURL(s.url);
	recordedSnippet.value = null;
	snippetTrim.value = null;
	snippetDialogOpen.value = false;
}

/** "Close for now": hide the dialog but keep the clip for later. */
export function hideSnippetDialog(): void {
	snippetDialogOpen.value = false;
}

/**
 * Toolbar record button (idle): reopen the stored clip, or start a new
 * recording when there is none.
 */
export function openOrStartSnippet(movieTitle?: string): void {
	if (recordedSnippet.value) snippetDialogOpen.value = true;
	else startSnippet(movieTitle);
}

/** "Hide Recording": remove the toolbar button and drop any stored clip. */
export function disableSnippetTool(): void {
	if (isRecordingSnippet.value) return; // the menu disables this while recording
	discardSnippet();
	snippetToolEnabled.value = false;
}

/** Sanitised base filename for a snippet (no extension). */
export function snippetFilenameBase(movieTitle?: string): string {
	const safe = (movieTitle ?? 'snippet').replace(/[^\w.-]+/g, '_').slice(0, 60);
	return `${safe}-snippet`;
}

/** Trigger a browser download of the (full) recorded clip. */
export function downloadSnippet(): void {
	const s = recordedSnippet.value;
	if (!s) return;
	const a = document.createElement('a');
	a.href = s.url;
	a.download = `${snippetFilenameBase(s.movieTitle)}.${snippetExt(s.mimeType)}`;
	document.body.appendChild(a);
	a.click();
	a.remove();
}

/** Trigger a download of an arbitrary blob (used for the trimmed clip). */
export function downloadBlobAs(blob: Blob, filenameNoExt: string, mimeType: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = `${filenameNoExt}.${snippetExt(mimeType)}`;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function onceEvent(el: HTMLMediaElement, ev: string): Promise<void> {
	return new Promise((resolve, reject) => {
		const ok = () => {
			cleanup();
			resolve();
		};
		const no = () => {
			cleanup();
			reject(new Error(`${ev} failed`));
		};
		const cleanup = () => {
			el.removeEventListener(ev, ok);
			el.removeEventListener('error', no);
		};
		el.addEventListener(ev, ok, { once: true });
		el.addEventListener('error', no, { once: true });
	});
}

function seekTo(video: HTMLVideoElement, t: number): Promise<void> {
	return new Promise((resolve) => {
		const done = () => {
			video.removeEventListener('seeked', done);
			resolve();
		};
		video.addEventListener('seeked', done, { once: true });
		try {
			video.currentTime = t;
		} catch {
			resolve();
		}
	});
}

/**
 * Re-encode the `[startSec, endSec]` region of a recorded clip into a new Blob,
 * fully in-browser (no server). Plays a hidden element through
 * captureStream()+MediaRecorder; audio is tapped via Web Audio so the re-encode
 * is silent to the speakers. Runs in real time (region length) — report
 * progress via `onProgress`. Throws on unsupported / blocked playback so the
 * caller can fall back to the full clip.
 */
export async function trimVideoBlob(
	blob: Blob,
	mimeType: string,
	startSec: number,
	endSec: number,
	onProgress?: (fraction: number) => void,
): Promise<Blob> {
	if (typeof MediaRecorder === 'undefined') throw new Error('MediaRecorder unsupported');
	const url = URL.createObjectURL(blob);
	const video = document.createElement('video');
	video.src = url;
	video.preload = 'auto';
	(video as HTMLVideoElement & { playsInline?: boolean }).playsInline = true;
	video.muted = false;
	video.volume = 1;
	let ctx: AudioContext | null = null;

	try {
		await onceEvent(video, 'loadedmetadata');

		// Audio: route through Web Audio so capture works but nothing hits the
		// speakers during the re-encode.
		let audioTrack: MediaStreamTrack | null = null;
		try {
			const AC =
				window.AudioContext ??
				(window as unknown as { webkitAudioContext?: typeof AudioContext })
					.webkitAudioContext;
			if (AC) {
				ctx = new AC();
				const node = ctx.createMediaElementSource(video);
				const dest = ctx.createMediaStreamDestination();
				node.connect(dest);
				audioTrack = dest.stream.getAudioTracks()[0] ?? null;
				await ctx.resume().catch(() => {});
			}
		} catch {
			ctx = null;
		}

		const cap = (
			video as HTMLVideoElement & { captureStream?: () => MediaStream }
		).captureStream?.();
		const videoTrack = cap?.getVideoTracks()[0];
		if (!videoTrack) throw new Error('captureStream unavailable');

		const out = new MediaStream();
		out.addTrack(videoTrack);
		const at = audioTrack ?? cap?.getAudioTracks()[0] ?? null;
		if (at) out.addTrack(at);

		const recOpts: MediaRecorderOptions = {
			audioBitsPerSecond: RECORD_AUDIO_BPS,
			videoBitsPerSecond: RECORD_VIDEO_BPS,
		};
		if (MediaRecorder.isTypeSupported(mimeType)) recOpts.mimeType = mimeType;
		let recorder: MediaRecorder;
		try {
			recorder = new MediaRecorder(out, recOpts);
		} catch {
			recorder = new MediaRecorder(out, recOpts.mimeType ? { mimeType } : undefined);
		}
		const chunks: Blob[] = [];
		recorder.ondataavailable = (e) => {
			if (e.data && e.data.size > 0) chunks.push(e.data);
		};
		const stopped = new Promise<void>((res) => {
			recorder.onstop = () => res();
		});

		await seekTo(video, startSec);
		recorder.start();
		try {
			await video.play();
		} catch {
			try {
				recorder.stop();
			} catch {
				/* ignore */
			}
			throw new Error('playback blocked');
		}

		const span = Math.max(0.1, endSec - startSec);
		await new Promise<void>((resolve) => {
			let raf = 0;
			const tick = () => {
				const t = video.currentTime;
				onProgress?.(Math.min(1, Math.max(0, (t - startSec) / span)));
				if (t >= endSec - 0.02 || video.ended) {
					cancelAnimationFrame(raf);
					resolve();
					return;
				}
				raf = requestAnimationFrame(tick);
			};
			raf = requestAnimationFrame(tick);
		});

		try {
			video.pause();
		} catch {
			/* ignore */
		}
		if (recorder.state !== 'inactive') recorder.stop();
		await stopped;
		onProgress?.(1);
		return new Blob(chunks, { type: mimeType });
	} finally {
		try {
			video.pause();
		} catch {
			/* ignore */
		}
		video.removeAttribute('src');
		video.load();
		ctx?.close().catch(() => {});
		URL.revokeObjectURL(url);
	}
}

/** True when the clip needs the server conversion to download as MP4. */
export function needsMp4Conversion(mimeType: string): boolean {
	return !mimeType.includes('mp4');
}

/**
 * Convert (and optionally trim, same pass) a WebM clip to H.264/AAC MP4 on the
 * server — `POST /stream/snippet/mp4`. Browsers that can't record MP4 (Linux
 * Chromium, Firefox) still download an MP4.
 */
export async function convertSnippetToMp4(
	blob: Blob,
	range?: { start: number; end: number },
): Promise<Blob> {
	const form = new FormData();
	form.append('clip', blob, 'clip.webm');
	const qs = range ? `?start=${range.start.toFixed(3)}&end=${range.end.toFixed(3)}` : '';
	const token = localStorage.getItem('mu_token');
	const res = await fetch(`/api/v1/stream/snippet/mp4${qs}`, {
		method: 'POST',
		headers: token ? { Authorization: `Bearer ${token}` } : {},
		credentials: 'include',
		body: form,
	});
	if (!res.ok) throw new Error(`Conversion failed (${res.status})`);
	return res.blob();
}
