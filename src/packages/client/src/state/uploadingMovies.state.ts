import type { UploadDetectedMovie, UploadImportedEvent } from '@mu/shared';
import { signal } from '@preact/signals';
import { wsService } from '@/services/websocket.service';
import { currentPage, fetchMovies } from '@/state/library.state';
import { activeUpload, uploadSentBytes } from '@/state/upload-progress.state';

/**
 * Placeholder Library cards for movies that are still uploading. The upload
 * modal registers one per indexable video file (from `/library/upload/detect`);
 * each moves uploading → processing (file written, waiting for the scan) →
 * gone (the real card replaces it on `upload:imported`) or skipped.
 */

export type UploadingPhase = 'uploading' | 'processing' | 'skipped';

export interface UploadingMovie {
	uploadId: string;
	relativePath: string;
	title: string;
	year: number | null;
	posterUrl: string | null;
	/** Byte offset of this file within the whole upload, and its size. */
	byteStart: number;
	size: number;
	phase: UploadingPhase;
}

export const uploadingMovies = signal<UploadingMovie[]>([]);

/** Upload percent (0–100) of one placeholder, from the global byte counter. */
export function uploadPercent(m: UploadingMovie): number {
	if (m.phase !== 'uploading') return 100;
	if (activeUpload.value?.uploadId !== m.uploadId || m.size <= 0) return 0;
	const done = uploadSentBytes.value - m.byteStart;
	return Math.max(0, Math.min(100, Math.floor((done / m.size) * 100)));
}

let listening = false;
function listen(): void {
	if (listening) return;
	listening = true;
	wsService.subscribe('upload');
	wsService.on('upload:imported', (data: unknown) => {
		const ev = data as UploadImportedEvent;
		if (!ev?.uploadId) return;
		const hit = uploadingMovies.value.find(
			(m) => m.uploadId === ev.uploadId && m.relativePath === ev.relativePath,
		);
		if (!hit) return;
		if (ev.movieId) {
			// The real card arrives with this refresh; drop the placeholder.
			void fetchMovies(currentPage.value).finally(() => removeWhere((m) => sameFile(m, hit)));
		} else {
			setPhase(ev.uploadId, ev.relativePath, 'skipped');
			window.setTimeout(() => removeWhere((m) => sameFile(m, hit)), 8000);
		}
	});
}

function sameFile(a: UploadingMovie, b: UploadingMovie): boolean {
	return a.uploadId === b.uploadId && a.relativePath === b.relativePath;
}

function removeWhere(pred: (m: UploadingMovie) => boolean): void {
	uploadingMovies.value = uploadingMovies.value.filter((m) => !pred(m));
}

function setPhase(uploadId: string, relativePath: string | null, phase: UploadingPhase): void {
	uploadingMovies.value = uploadingMovies.value.map((m) =>
		m.uploadId === uploadId && (relativePath == null || m.relativePath === relativePath)
			? { ...m, phase }
			: m,
	);
}

/**
 * Register placeholders for an upload about to start. `order` is the upload's
 * file list in send order (for each file's byte offset).
 */
export function registerUploadingMovies(
	uploadId: string,
	detected: UploadDetectedMovie[],
	order: { relativePath: string; size: number }[],
): void {
	listen();
	const offsets = new Map<string, { start: number; size: number }>();
	let offset = 0;
	for (const f of order) {
		offsets.set(f.relativePath, { start: offset, size: f.size });
		offset += f.size;
	}
	const added: UploadingMovie[] = detected
		.filter((d) => d.willIndex)
		.map((d) => ({
			uploadId,
			relativePath: d.relativePath,
			title: d.matchedTitle || d.title,
			year: d.matchedYear ?? d.year,
			posterUrl: d.posterUrl ?? null,
			byteStart: offsets.get(d.relativePath)?.start ?? 0,
			size: offsets.get(d.relativePath)?.size ?? 0,
			phase: 'uploading' as const,
		}));
	if (added.length) uploadingMovies.value = [...added, ...uploadingMovies.value];
}

/** One file of the upload finished writing — its card waits for the scan. */
export function markUploadFileDone(uploadId: string, relativePath: string): void {
	setPhase(uploadId, relativePath, 'processing');
}

/** The upload was cancelled or failed — drop its placeholders. */
export function dropUploadingMovies(uploadId: string): void {
	removeWhere((m) => m.uploadId === uploadId);
}

/**
 * Safety net: a processing placeholder the server never resolved (lost WS
 * event) is removed after 25 minutes.
 */
export function expireUploadingMovies(uploadId: string): void {
	window.setTimeout(
		() => removeWhere((m) => m.uploadId === uploadId && m.phase === 'processing'),
		25 * 60 * 1000,
	);
}
