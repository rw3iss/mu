import { existsSync } from 'node:fs';
import { access, copyFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import ffmpeg from 'fluent-ffmpeg';
import { SAFE_INPUT_OPTIONS } from '../../common/ffmpeg-input.js';
import { GuidResolverService } from '../../common/guid-resolver.service.js';
import { ConfigService } from '../../config/config.service.js';

interface SubtitleTrack {
	index: number;
	language: string;
	title: string;
	external?: boolean;
	forced?: boolean;
	codec?: string;
	/** Source sidecar filename (external tracks) — distinguishes multiple
	 * downloads of the same language and drives precise deletion. */
	fileName?: string;
}

/** Subtitle codecs that ffmpeg can write as SRT text. */
export const TEXT_SUBTITLE_CODECS = new Set([
	'subrip',
	'srt',
	'ass',
	'ssa',
	'mov_text',
	'webvtt',
	'text',
	'microdvd',
	'subviewer',
]);

export interface EmbeddedSubtitle {
	/** Subtitle-relative stream index (`-map 0:s:<index>`). */
	index: number;
	codec: string;
	language: string;
	title?: string;
	forced: boolean;
	hearingImpaired: boolean;
}

export interface ExportedSubtitle {
	fileName: string;
	language: string;
	title?: string;
	forced: boolean;
	/** The embedded stream it came from. */
	fromIndex: number;
	/** This call wrote the file (false = an identical sidecar already existed). */
	created: boolean;
}

async function sameContent(filePath: string, data: Buffer): Promise<boolean> {
	try {
		const info = await stat(filePath);
		if (info.size !== data.length) return false;
		return (await readFile(filePath)).equals(data);
	} catch {
		return false;
	}
}

/** Folders next to a video that hold its subtitle files. */
const SUBTITLE_SUBDIRS = ['Subs', 'Subtitles', 'subs', 'subtitles'];

/** Language names used as sidecar file names (`Subs/English.srt`) → ISO 639-2. */
const LANGUAGE_NAME_CODES: Record<string, string> = {
	english: 'eng',
	spanish: 'spa',
	espanol: 'spa',
	french: 'fre',
	francais: 'fre',
	german: 'ger',
	deutsch: 'ger',
	italian: 'ita',
	portuguese: 'por',
	brazilian: 'por',
	russian: 'rus',
	japanese: 'jpn',
	korean: 'kor',
	chinese: 'chi',
	mandarin: 'chi',
	cantonese: 'chi',
	arabic: 'ara',
	hindi: 'hin',
	dutch: 'dut',
	swedish: 'swe',
	danish: 'dan',
	norwegian: 'nor',
	finnish: 'fin',
	polish: 'pol',
	turkish: 'tur',
	czech: 'cze',
	hungarian: 'hun',
	romanian: 'rum',
	greek: 'gre',
	hebrew: 'heb',
	thai: 'tha',
	vietnamese: 'vie',
	ukrainian: 'ukr',
	bulgarian: 'bul',
	croatian: 'hrv',
	serbian: 'srp',
	indonesian: 'ind',
	malay: 'may',
};

/**
 * Match a file-name segment that is a language name, with an optional
 * qualifier: "English", "English(SDH)", "English_SDH", "Spanish (Latin)".
 * Returns the ISO code and the qualifier ("SDH", "Latin"), or null.
 */
export function matchLanguageName(segment: string): { code: string; qualifier: string } | null {
	const m = /^\s*([a-z]+)\s*(?:[\s_-]*\(([^)]*)\)|[\s_-]+(.+))?\s*$/i.exec(
		segment.normalize('NFKD').replace(/\p{M}/gu, ''),
	);
	if (!m) return null;
	const code = LANGUAGE_NAME_CODES[m[1]!.toLowerCase()];
	if (!code) return null;
	// Without parentheses only a known tag may follow, so a movie named
	// "French Kiss" is not read as French subtitles.
	if (m[3] && !/^(sdh|hi|cc|forced|full|signs)$/i.test(m[3].trim())) return null;
	return { code, qualifier: (m[2] ?? m[3] ?? '').trim() };
}

@Injectable()
export class SubtitleService {
	private readonly logger = new Logger(SubtitleService.name);
	private readonly cacheDir: string;

	constructor(
		private readonly guidResolver: GuidResolverService,
		private readonly config: ConfigService,
	) {
		// Anchor under the configurable cache root (cache.subtitleDir is resolved
		// from cache.dir at load time); fall back to the legacy relative path.
		const configured = this.config.get<string>('cache.subtitleDir', '');
		this.cacheDir = configured
			? path.resolve(configured)
			: path.resolve('data/cache/subtitles');
	}

	/**
	 * Extract embedded subtitle tracks from a video file using ffprobe,
	 * then extract each subtitle stream to WebVTT format.
	 * Returns metadata about the discovered subtitle tracks.
	 */
	async extractSubtitles(
		filePath: string,
		movieFileId: string,
		/** Pre-loaded subtitle track info from DB (skips FFprobe if provided) */
		storedTracks?: {
			index: number;
			language?: string;
			title?: string;
			codec?: string;
			forced?: boolean;
			external?: boolean;
			fileName?: string;
		}[],
	): Promise<SubtitleTrack[]> {
		const outputDir = this.getSubtitleDir(movieFileId);
		await mkdir(outputDir, { recursive: true });

		const tracks: SubtitleTrack[] = [];

		// Use stored track info if available (avoids FFprobe)
		if (storedTracks && storedTracks.length > 0) {
			for (let i = 0; i < storedTracks.length; i++) {
				const track = storedTracks[i]!;
				const outputPath = path.join(outputDir, `${i}.vtt`);
				const pushStored = () =>
					tracks.push({
						index: i,
						language: track.language || 'und',
						title: track.title || `Track ${i}`,
						forced: track.forced,
						codec: track.codec,
						external: track.external,
						fileName: track.fileName,
					});

				// Skip extraction if VTT already exists from a previous session
				try {
					await access(outputPath);
					pushStored();
					continue;
				} catch {
					// Not yet extracted
				}

				try {
					if (track.external) {
						// External tracks live in a sidecar file, not an embedded
						// stream — convert that, don't ffmpeg-extract from the video.
						const sidecar = this.resolveSidecarPath(filePath, track);
						if (!sidecar) {
							this.logger.warn(
								`External subtitle sidecar missing for stored track ${i} (${track.fileName || track.language})`,
							);
							continue;
						}
						await this.convertToVtt(sidecar, outputPath);
					} else {
						// Stored embedded `index` is the subtitle-relative index
						// (importer + probe both number subtitle streams 0..n).
						await this.extractTrack(filePath, `0:s:${track.index}`, outputPath);
					}
					pushStored();
				} catch (err) {
					this.logger.warn(
						`Failed to prepare subtitle track ${i} from ${path.basename(filePath)}: ${err}`,
					);
				}
			}
		} else {
			// Fallback: probe the file for embedded subtitles
			try {
				const probeData = await this.probe(filePath);
				const subtitleStreams = (probeData.streams || []).filter(
					(stream: any) => stream.codec_type === 'subtitle',
				);

				for (let i = 0; i < subtitleStreams.length; i++) {
					const stream = subtitleStreams[i];
					const language = stream.tags?.language || 'und';
					const title = stream.tags?.title || `Track ${i}`;
					const outputPath = path.join(outputDir, `${i}.vtt`);

					// Skip if already extracted
					try {
						await access(outputPath);
						tracks.push({ index: i, language, title });
						continue;
					} catch {}

					try {
						await this.extractTrack(filePath, `0:s:${i}`, outputPath);
						tracks.push({ index: i, language, title });
						this.logger.debug(
							`Extracted subtitle track ${i} (${language}) from ${path.basename(filePath)}`,
						);
					} catch (err) {
						this.logger.warn(
							`Failed to extract subtitle track ${i} from ${path.basename(filePath)}: ${err}`,
						);
					}
				}
			} catch (err) {
				this.logger.warn(
					`ffprobe unavailable, skipping embedded subtitle extraction: ${err}`,
				);
			}
		}

		// Discover and convert external subtitle files — but skip any sidecar
		// already represented by a stored track, otherwise external subs get
		// duplicated (the stored list already includes them, which then renders
		// a phantom second entry whose index doesn't exist in the DB).
		const knownSidecars = new Set<string>();
		for (const t of storedTracks ?? []) {
			if (!t.external) continue;
			const p = this.resolveSidecarPath(filePath, t);
			if (p) knownSidecars.add(path.basename(p).toLowerCase());
		}
		try {
			const externalFiles = await this.findExternalSubtitles(filePath);
			for (const extFile of externalFiles) {
				if (knownSidecars.has(path.basename(extFile).toLowerCase())) continue;
				const idx = tracks.length;
				const parsed = this.parseSubtitleFilename(extFile);
				const outputPath = path.join(outputDir, `${idx}.vtt`);

				try {
					await this.convertToVtt(extFile, outputPath);
					tracks.push({
						index: idx,
						language: parsed.language,
						title: parsed.title,
						external: true,
						fileName: path.basename(extFile),
					});
					this.logger.debug(`Converted external subtitle: ${path.basename(extFile)}`);
				} catch (err) {
					this.logger.warn(`Failed to convert external subtitle ${extFile}: ${err}`);
				}
			}
		} catch (err) {
			this.logger.warn(`Failed to find external subtitles: ${err}`);
		}

		if (tracks.length === 0) {
			this.logger.debug(`No subtitles found for ${path.basename(filePath)}`);
		}

		return tracks;
	}

	/**
	 * Get the file path for a specific extracted subtitle track in WebVTT format.
	 */
	getSubtitleFile(movieFileId: string, trackIndex: number): string {
		return path.join(this.getSubtitleDir(movieFileId), `${trackIndex}.vtt`);
	}

	/**
	 * Search for external subtitle files (.srt, .vtt, .ass) located alongside
	 * the video file and in common subtitle subdirectories.
	 * Returns an array of absolute paths to discovered subtitle files.
	 */
	async findExternalSubtitles(videoFilePath: string): Promise<string[]> {
		const dir = path.dirname(videoFilePath);
		const baseName = path.basename(videoFilePath, path.extname(videoFilePath));
		const subtitleExtensions = ['.srt', '.vtt', '.ass', '.ssa', '.sub'];
		const subtitleFiles: string[] = [];

		// Search in the same directory as the video
		try {
			const files = await readdir(dir);
			for (const file of files) {
				const ext = path.extname(file).toLowerCase();
				if (!subtitleExtensions.includes(ext)) continue;
				if (file.startsWith(baseName)) {
					subtitleFiles.push(path.join(dir, file));
				}
			}
		} catch {
			// directory not readable
		}

		// Also search in common subtitle subdirectories
		for (const subDir of SUBTITLE_SUBDIRS) {
			const subDirPath = path.join(dir, subDir);
			let subFiles: string[];
			try {
				subFiles = await readdir(subDirPath);
			} catch {
				continue;
			}
			for (const file of subFiles) {
				const ext = path.extname(file).toLowerCase();
				if (!subtitleExtensions.includes(ext)) continue;
				// Accept all subtitle files in dedicated subtitle directories
				subtitleFiles.push(path.join(subDirPath, file));
			}
		}

		return subtitleFiles;
	}

	/**
	 * Parse language and forced flag from a subtitle filename.
	 * Handles: movie.en.srt, movie.English.srt, movie.forced.en.srt
	 */
	parseSubtitleFilename(filePath: string): { language: string; title: string; forced: boolean } {
		const fileName = path.basename(filePath, path.extname(filePath));
		const parts = fileName.split('.');
		const forced = parts.some((p) => p.toLowerCase() === 'forced');

		// Common ISO 639-1 and 639-2 codes
		const langCodes = new Set([
			'en',
			'eng',
			'es',
			'spa',
			'fr',
			'fra',
			'de',
			'deu',
			'ger',
			'it',
			'ita',
			'pt',
			'por',
			'ru',
			'rus',
			'ja',
			'jpn',
			'ko',
			'kor',
			'zh',
			'zho',
			'chi',
			'ar',
			'ara',
			'hi',
			'hin',
			'nl',
			'nld',
			'dut',
			'sv',
			'swe',
			'da',
			'dan',
			'no',
			'nor',
			'fi',
			'fin',
			'pl',
			'pol',
			'tr',
			'tur',
			'cs',
			'ces',
			'cze',
			'hu',
			'hun',
			'ro',
			'ron',
			'rum',
			'el',
			'ell',
			'gre',
			'he',
			'heb',
			'th',
			'tha',
			'vi',
			'vie',
			'uk',
			'ukr',
			'bg',
			'bul',
			'hr',
			'hrv',
			'sr',
			'srp',
		]);

		let language = 'und';
		let langIdx = -1;
		// Qualifier in parentheses on the language segment, e.g. "English(SDH)".
		let qualifier = '';
		// Scan right-to-left. Segment 0 counts only when it is a language NAME
		// (e.g. `Subs/English.srt`) — a bare code there is the movie name.
		for (let i = parts.length - 1; i >= 0; i--) {
			const raw = parts[i]!.trim();
			const part = raw.toLowerCase();
			if (part === 'forced') continue;
			if (i >= 1 && langCodes.has(part)) {
				language = part;
				langIdx = i;
				break;
			}
			const named = matchLanguageName(raw);
			if (named) {
				language = named.code;
				qualifier = named.qualifier;
				langIdx = i;
				break;
			}
		}

		// Any segments AFTER the language code are a distinguishing tag (e.g. the
		// release name we attach on download), so multiple same-language
		// subtitles don't all collapse to a bare "EN".
		const extras =
			langIdx >= 0
				? parts.slice(langIdx + 1).filter((p) => p && p.toLowerCase() !== 'forced')
				: [];
		if (qualifier) extras.unshift(qualifier);
		let title = language.toUpperCase();
		if (forced) title += ' (Forced)';
		if (extras.length) title += ` · ${extras.join('.')}`;
		return { language, title, forced };
	}

	/**
	 * Locate the sidecar file for a stored external track: the exact `fileName`
	 * when present, else the legacy `<base>.<lang>.<ext>` convention.
	 */
	private resolveSidecarPath(
		videoFilePath: string,
		track: { language?: string; fileName?: string },
	): string | null {
		const dir = path.dirname(videoFilePath);
		if (track.fileName) {
			// Sidecars found in a `Subs/` style folder are stored by base name.
			for (const sub of ['', ...SUBTITLE_SUBDIRS]) {
				const p = path.join(dir, sub, track.fileName);
				if (existsSync(p)) return p;
			}
			return null;
		}
		const base = path.basename(videoFilePath, path.extname(videoFilePath));
		const lang = track.language || 'en';
		for (const ext of ['.srt', '.vtt', '.ass', '.ssa', '.sub']) {
			const p = path.join(dir, `${base}.${lang}${ext}`);
			if (existsSync(p)) return p;
		}
		return null;
	}

	/**
	 * Convert an external subtitle file to WebVTT format.
	 * If already VTT, copies it directly.
	 */
	async convertToVtt(inputPath: string, outputPath: string): Promise<void> {
		const ext = path.extname(inputPath).toLowerCase();
		const { copyFile, readFile: readF, writeFile: writeF } = await import('node:fs/promises');

		if (ext === '.vtt') {
			await copyFile(inputPath, outputPath);
			return;
		}

		// Pure-JS SRT → VTT conversion (no ffmpeg needed for the most common case)
		if (ext === '.srt') {
			try {
				let content = await readF(inputPath, 'utf-8');
				// Remove BOM if present
				if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);
				// Replace SRT timestamps (comma separator) with VTT (dot separator)
				const vtt = content.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
				await writeF(outputPath, `WEBVTT\n\n${vtt}`, 'utf-8');
				return;
			} catch {
				// Fall through to ffmpeg
			}
		}

		// Fallback to ffmpeg for other formats (ASS, SSA, SUB, etc.)
		return new Promise((resolve, reject) => {
			const command = ffmpeg(inputPath).inputOptions([...SAFE_INPUT_OPTIONS]);
			if (process.platform === 'win32') {
				command.inputOptions(['-hwaccel', 'none']);
			}
			command
				.outputOptions(['-c:s', 'webvtt'])
				.output(outputPath)
				.on('error', (err: Error) => reject(err))
				.on('end', () => resolve())
				.run();
		});
	}

	/**
	 * Delete cached subtitles for a movie file.
	 */
	async clearCache(movieFileId: string): Promise<void> {
		const dir = this.getSubtitleDir(movieFileId);
		if (existsSync(dir)) {
			await rm(dir, { recursive: true, force: true });
			this.logger.debug(
				`Cleared subtitle cache for file ${this.guidResolver.resolve(movieFileId)}`,
			);
		}
	}

	/**
	 * The embedded subtitle streams of a file, numbered like the stored
	 * tracks (subtitle-relative `index`). Throws when ffprobe fails.
	 */
	async listEmbedded(filePath: string): Promise<EmbeddedSubtitle[]> {
		const data = await this.probe(filePath);
		return (data.streams || [])
			.filter((s: any) => s.codec_type === 'subtitle')
			.map((s: any, i: number) => ({
				index: i,
				codec: String(s.codec_name ?? 'unknown'),
				language: String(s.tags?.language ?? 'und'),
				title: s.tags?.title ? String(s.tags.title) : undefined,
				forced: s.disposition?.forced === 1,
				hearingImpaired: s.disposition?.hearing_impaired === 1,
			}));
	}

	/**
	 * Copy every embedded TEXT subtitle stream of `srcPath` to an `.srt`
	 * sidecar named after `targetMoviePath` (`<base>.<lang>[.<tag>].srt`).
	 * Used before a conversion replaces a file: the MP4 output keeps only
	 * video + audio, so this is what keeps the subtitles. Bitmap subtitles
	 * (PGS, DVD) cannot become text and are skipped. Never throws; returns
	 * the sidecars written.
	 */
	async exportTextTracksToSidecars(
		srcPath: string,
		targetMoviePath: string,
	): Promise<ExportedSubtitle[]> {
		let embedded: EmbeddedSubtitle[];
		try {
			embedded = await this.listEmbedded(srcPath);
		} catch (err) {
			this.logger.warn(`Could not probe subtitles of ${path.basename(srcPath)}: ${err}`);
			return [];
		}
		const dir = path.dirname(targetMoviePath);
		const base = path.basename(targetMoviePath, path.extname(targetMoviePath));
		const used = new Set<string>();
		const out: ExportedSubtitle[] = [];
		for (const track of embedded) {
			if (!TEXT_SUBTITLE_CODECS.has(track.codec.toLowerCase())) {
				this.logger.warn(
					`Subtitle stream ${track.index} (${track.codec}) of ${path.basename(srcPath)} is a bitmap format and cannot be kept`,
				);
				continue;
			}
			const lang = /^[a-z]{2,3}$/i.test(track.language)
				? track.language.toLowerCase()
				: 'und';
			const tags: string[] = [];
			if (track.forced) tags.push('forced');
			if (track.hearingImpaired) tags.push('sdh');
			const stem = `${base}.${lang}${tags.length ? `.${tags.join('.')}` : ''}`;
			// Extract to a temp file first: a retry after a failed conversion
			// finds its own earlier sidecar and reuses it instead of writing a
			// `.trackN` duplicate.
			const tmp = path.join(
				os.tmpdir(),
				`mu-sub-${process.pid}-${Date.now()}-${track.index}-${Math.random().toString(36).slice(2)}.srt`,
			);
			try {
				await this.runFfmpeg(srcPath, ['-map', `0:s:${track.index}`, '-c:s', 'srt'], tmp);
				const data = await readFile(tmp);
				let name = `${stem}.srt`;
				let created = true;
				for (let n = 2; ; n++) {
					if (!used.has(name.toLowerCase())) {
						const target = path.join(dir, name);
						if (!existsSync(target)) break;
						if (await sameContent(target, data)) {
							created = false;
							break;
						}
					}
					name = `${stem}.track${n}.srt`;
				}
				used.add(name.toLowerCase());
				if (created) await copyFile(tmp, path.join(dir, name));
				out.push({
					fileName: name,
					language: lang,
					title: track.title,
					forced: track.forced,
					fromIndex: track.index,
					created,
				});
			} catch (err) {
				this.logger.warn(
					`Failed to export subtitle stream ${track.index} of ${path.basename(srcPath)}: ${err}`,
				);
			} finally {
				await rm(tmp, { force: true }).catch(() => {});
			}
		}
		return out;
	}

	private runFfmpeg(input: string, outputOptions: string[], output: string): Promise<void> {
		return new Promise((resolve, reject) => {
			ffmpeg(input)
				.inputOptions([...SAFE_INPUT_OPTIONS])
				.outputOptions(outputOptions)
				.output(output)
				.on('error', (err: Error) => reject(err))
				.on('end', () => resolve())
				.run();
		});
	}

	/**
	 * Get the cache directory for a specific movie file's subtitles.
	 */
	private getSubtitleDir(movieFileId: string): string {
		return path.join(this.cacheDir, movieFileId);
	}

	/**
	 * Run ffprobe on a file and return the parsed metadata.
	 */
	private probe(filePath: string): Promise<any> {
		return new Promise((resolve, reject) => {
			ffmpeg.ffprobe(filePath, [...SAFE_INPUT_OPTIONS], (err: Error | null, data: any) => {
				if (err) return reject(err);
				resolve(data);
			});
		});
	}

	/**
	 * Extract a single subtitle track to WebVTT format using FFmpeg.
	 */
	private extractTrack(inputPath: string, map: string, outputPath: string): Promise<void> {
		return new Promise((resolve, reject) => {
			const command = ffmpeg(inputPath).inputOptions([...SAFE_INPUT_OPTIONS]);
			if (process.platform === 'win32') {
				command.inputOptions(['-hwaccel', 'none']);
			}
			command
				.outputOptions(['-map', map, '-c:s', 'webvtt'])
				.output(outputPath)
				.on('error', (err: Error) => reject(err))
				.on('end', () => resolve())
				.run();
		});
	}
}
