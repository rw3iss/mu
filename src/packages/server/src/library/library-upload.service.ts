import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
	type PendingUploadImport,
	type UploadDetectedMovie,
	type UploadImportedEvent,
	WsEvent,
} from '@mu/shared';
import {
	BadRequestException,
	ConflictException,
	Injectable,
	Logger,
	NotFoundException,
	PayloadTooLargeException,
} from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service.js';
import { movieFiles, movies } from '../database/schema/index.js';
import { EventsService } from '../events/events.service.js';
import { isExtrasPath, parseEpisodeKey } from '../grouping/title-sanitiser.js';
import { TmdbProvider } from '../metadata/providers/tmdb.provider.js';
import { VideoImporter } from './importers/video-importer.js';
import { LibraryService } from './library.service.js';
import { LibraryJobsService } from './library-jobs.service.js';

/** Hard ceiling per uploaded file (50 GB) — well above any real movie. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024 * 1024;

/** Top-level uploads must be a real movie file. */
const VIDEO_EXTS = new Set([
	'.mkv',
	'.mp4',
	'.avi',
	'.mov',
	'.m4v',
	'.webm',
	'.ts',
	'.m2ts',
	'.wmv',
	'.flv',
	'.mpg',
	'.mpeg',
]);

/** Files nested inside an uploaded folder may also be these companions. */
const COMPANION_EXTS = new Set([
	'.srt',
	'.sub',
	'.ass',
	'.ssa',
	'.vtt',
	'.idx',
	'.nfo',
	'.txt',
	'.json',
	'.jpg',
	'.jpeg',
	'.png',
	'.webp',
]);

/** Drop pending uploader attributions older than this (scan never matched). */
const ATTRIBUTION_TTL_MS = 2 * 60 * 60 * 1000;

/** How often finalized uploads are checked for their imported movie row. */
const IMPORT_POLL_MS = 3000;
/** After the source scan completes, wait this long before calling a file skipped. */
const IMPORT_GRACE_MS = 20_000;
/** Give up on a finalized upload whose scan never reported (scan failed / queued). */
const IMPORT_TIMEOUT_MS = 20 * 60 * 1000;
/** Drop a written file whose upload was never finalized (cancelled / tab closed). */
const UNFINALIZED_TTL_MS = 2 * 60 * 60 * 1000;
/** Forget scan start times after this (a scan that never reported completion). */
const SCAN_START_TTL_MS = 24 * 60 * 60 * 1000;
/** Max paths per `file_path IN (…)` poll query (SQLite variable limit headroom). */
const POLL_BATCH = 500;
/** TMDB lookups per detect call (the rest show the parsed name only). */
const DETECT_TMDB_LIMIT = 12;
const TMDB_POSTER_BASE = 'https://image.tmdb.org/t/p/w342';

/** A written video file waiting for the scan to import it. */
interface TrackedImport {
	uploadId: string;
	sourceId: string;
	relativePath: string;
	/** Uploader (pending list is filtered to the caller; admins see all). */
	userId: string;
	/** When the file finished writing — unfinalized entries expire from here. */
	writtenAt: number;
	/** Set by finalize — only finalized uploads are resolved. */
	finalizedAt?: number;
	/** Set when the source scan completes: resolve as skipped after this. */
	deadline?: number;
}

export interface UploadTarget {
	id: string;
	path: string;
	label: string | null;
	/** Marked default in Settings → Library. */
	isDefault: boolean;
}

/**
 * Direct library uploads: a contributor/admin streams a movie file (or the
 * files of a folder, one request each) straight onto a configured media source
 * path, after which the source is rescanned so Mu picks the movie up. Writes
 * stream to disk (never buffered) so multi-GB files don't blow the heap, and
 * are placed at `<sourcePath>/<relativePath>` with the folder structure rebuilt.
 */
@Injectable()
export class LibraryUploadService {
	private readonly logger = new Logger(LibraryUploadService.name);

	/** absolute written path → uploader, consumed when the scan adds the movie. */
	private readonly pendingUploaders = new Map<string, { userId: string; at: number }>();

	/** absolute written path → upload it belongs to, until imported/skipped. */
	private readonly trackedImports = new Map<string, TrackedImport>();
	private importTimer: ReturnType<typeof setInterval> | null = null;
	/** scan log id → when that scan started (to tell pre- from post-finalize scans). */
	private readonly scanStarts = new Map<string, number>();

	constructor(
		private readonly library: LibraryService,
		private readonly libraryJobs: LibraryJobsService,
		private readonly events: EventsService,
		private readonly database: DatabaseService,
		private readonly videoImporter: VideoImporter,
		private readonly tmdb: TmdbProvider,
	) {
		// Attribute an uploaded movie to its uploader once the scan creates it.
		this.events.on(WsEvent.LIBRARY_MOVIE_ADDED, (data: unknown) => {
			this.attributeUpload(data as { movieId?: string }).catch(() => {});
		});
		this.events.on(WsEvent.SCAN_STARTED, (data: unknown) => {
			const logId = (data as { logId?: string })?.logId;
			if (!logId) return;
			const now = Date.now();
			for (const [id, at] of this.scanStarts) {
				if (now - at > SCAN_START_TTL_MS) this.scanStarts.delete(id);
			}
			this.scanStarts.set(logId, now);
		});
		// Once a scan of the destination that STARTED after finalize is done,
		// files it didn't import were skipped. A scan already running when the
		// upload finalized may have walked the folder before the file existed.
		this.events.on(WsEvent.SCAN_COMPLETED, (data: unknown) => {
			const { sourceId, logId } = (data ?? {}) as { sourceId?: string; logId?: string };
			const startedAt = logId ? this.scanStarts.get(logId) : undefined;
			if (logId) this.scanStarts.delete(logId);
			if (startedAt == null) return;
			const deadline = Date.now() + IMPORT_GRACE_MS;
			for (const t of this.trackedImports.values()) {
				if (
					t.finalizedAt &&
					t.sourceId === sourceId &&
					!t.deadline &&
					startedAt >= t.finalizedAt
				)
					t.deadline = deadline;
			}
		});
	}

	/**
	 * Pre-check an upload before it starts: for each video file, will the scan
	 * index it (extras folder / size floor), what title it parses to, and the
	 * best TMDB match — so the client can show a placeholder card right away.
	 */
	async detect(
		sourceId: string,
		files: { relativePath: string; size: number }[],
	): Promise<{ movies: UploadDetectedMovie[] }> {
		const source = this.resolveSource(sourceId);
		const out: UploadDetectedMovie[] = [];
		for (const f of files ?? []) {
			let segs: string[];
			try {
				segs = this.segments(f.relativePath);
			} catch {
				continue;
			}
			const fileName = segs[segs.length - 1]!;
			if (!VIDEO_EXTS.has(path.extname(fileName).toLowerCase())) continue;
			const parsed = this.videoImporter.parseFilename(fileName);
			const target = path.join(source.path, ...segs);
			const extra = isExtrasPath(target, source.path);
			const small = Number(f.size) < this.videoImporter.minFileSizeBytes(fileName);
			out.push({
				relativePath: f.relativePath,
				title: parsed.title,
				year: parsed.year ?? null,
				episode: !!parseEpisodeKey(fileName),
				willIndex: !extra && !small,
				...(extra
					? { reason: 'extra' as const }
					: small
						? { reason: 'size' as const }
						: {}),
			});
		}

		// TMDB match for the indexable movies (episodes need a show lookup; skip).
		const lookups = out.filter((m) => m.willIndex && !m.episode).slice(0, DETECT_TMDB_LIMIT);
		await Promise.all(
			lookups.map(async (m) => {
				const hits = await this.tmdb
					.searchMovie(m.title, m.year ?? undefined)
					.catch(() => null);
				const best = hits?.[0];
				if (!best) return;
				m.tmdbId = best.id;
				m.matchedTitle = best.title;
				m.matchedYear = best.release_date ? Number(best.release_date.slice(0, 4)) : null;
				m.posterUrl = best.poster_path ? `${TMDB_POSTER_BASE}${best.poster_path}` : null;
			}),
		);
		return { movies: out };
	}

	/** Enabled movie (video) source paths offered as upload destinations. */
	listTargets(): UploadTarget[] {
		return this.library
			.getSources('video')
			.filter((s) => s.enabled)
			.map((s) => ({
				id: s.id,
				path: s.path,
				label: s.label ?? null,
				isDefault: !!s.isDefault,
			}));
	}

	private resolveSource(sourceId: string) {
		const source = this.library.getSources('video').find((s) => s.id === sourceId);
		if (!source) throw new NotFoundException('Unknown library destination');
		if (!source.enabled) throw new BadRequestException('That library destination is disabled');
		return source;
	}

	/** Split a client relative path into safe segments (no traversal/absolute). */
	private segments(relativePath: string): string[] {
		const segs = String(relativePath || '')
			.split(/[\\/]+/)
			.filter(Boolean);
		if (!segs.length) throw new BadRequestException('Missing upload path');
		for (const seg of segs) {
			if (seg === '.' || seg === '..' || seg.includes('\0')) {
				throw new BadRequestException('Invalid upload path');
			}
		}
		return segs;
	}

	/** Resolve+validate the on-disk target, guaranteeing it stays in the source. */
	private safeTarget(sourcePath: string, segs: string[]): string {
		const root = path.resolve(sourcePath);
		const target = path.resolve(root, ...segs);
		if (target !== root && !target.startsWith(root + path.sep)) {
			throw new BadRequestException('Upload path escapes the library folder');
		}
		return target;
	}

	/**
	 * Conflict pre-check: which of these top-level entry names already exist in
	 * the source root (a single file name, or the root folder of a folder upload).
	 */
	preflight(sourceId: string, names: string[]): { conflicts: string[] } {
		const source = this.resolveSource(sourceId);
		const conflicts: string[] = [];
		for (const raw of names ?? []) {
			const seg = String(raw)
				.split(/[\\/]+/)
				.filter(Boolean)[0];
			if (!seg || seg === '.' || seg === '..') continue;
			if (existsSync(path.join(source.path, seg))) conflicts.push(seg);
		}
		return { conflicts };
	}

	/** Stream one uploaded file to its destination under the source path. */
	async writeUpload(opts: {
		sourceId: string;
		relativePath: string;
		userId: string;
		stream: NodeJS.ReadableStream & { truncated?: boolean };
		/** For server-driven progress (WS). */
		uploadId?: string;
		fileTotal?: number;
	}): Promise<{ bytes: number; target: string }> {
		const source = this.resolveSource(opts.sourceId);
		const segs = this.segments(opts.relativePath);
		const isTopLevel = segs.length === 1;
		const ext = path.extname(segs[segs.length - 1]!).toLowerCase();

		if (isTopLevel && !VIDEO_EXTS.has(ext)) {
			throw new BadRequestException(
				'Only movie files can be uploaded directly (upload a folder for extras/subtitles).',
			);
		}
		if (!isTopLevel && !VIDEO_EXTS.has(ext) && !COMPANION_EXTS.has(ext)) {
			throw new BadRequestException(
				`File type not allowed in a library upload: ${ext || 'unknown'}`,
			);
		}

		const target = this.safeTarget(source.path, segs);
		if (existsSync(target)) {
			throw new ConflictException(`Already exists in the library: ${opts.relativePath}`);
		}

		await mkdir(path.dirname(target), { recursive: true });
		const tmp = `${target}.uploading`;

		// Count bytes as they stream to disk and emit throttled WS progress —
		// this is ground-truth progress (what's actually been written), robust
		// to proxy/XHR quirks that can stall the browser's own upload events.
		const uploadId = opts.uploadId;
		const fileTotal = opts.fileTotal ?? 0;
		let written = 0;
		let lastEmit = 0;
		const events = this.events;
		const relativePath = opts.relativePath;
		const emit = () => {
			if (!uploadId) return;
			events.emit(WsEvent.UPLOAD_PROGRESS, {
				uploadId,
				relativePath,
				bytesWritten: written,
				fileTotal,
			});
		};
		const counter = new Transform({
			transform(chunk: Buffer, _enc, cb) {
				written += chunk.length;
				const now = Date.now();
				if (now - lastEmit >= 400) {
					lastEmit = now;
					emit();
				}
				cb(null, chunk);
			},
		});

		try {
			await pipeline(opts.stream, counter, createWriteStream(tmp));
			emit(); // final 100% tick
		} catch (err) {
			await unlink(tmp).catch(() => {});
			throw err;
		}
		// @fastify/multipart flags truncation when the per-file limit is hit.
		if (opts.stream.truncated) {
			await unlink(tmp).catch(() => {});
			throw new PayloadTooLargeException('Upload exceeds the maximum allowed size');
		}

		await rename(tmp, target);
		const { size } = await stat(target);
		this.pendingUploaders.set(target, { userId: opts.userId, at: Date.now() });
		if (uploadId && VIDEO_EXTS.has(ext)) {
			this.trackedImports.set(target, {
				uploadId,
				sourceId: source.id,
				relativePath: opts.relativePath,
				userId: opts.userId,
				writtenAt: Date.now(),
			});
			this.ensureImportPolling();
		}
		this.logger.log(
			`Uploaded ${opts.relativePath} → ${source.label ?? source.path} (${size}b)`,
		);
		return { bytes: size, target };
	}

	/**
	 * Written upload video files whose movie row does not exist yet — the
	 * caller's own uploads, or every uploader's when `all` (admins).
	 */
	pendingImports(userId: string, all = false): PendingUploadImport[] {
		return [...this.trackedImports.values()]
			.filter((t) => all || t.userId === userId)
			.map((t) => ({
				uploadId: t.uploadId,
				relativePath: t.relativePath,
			}));
	}

	/** Kick off a scan of the destination so the upload is imported, + notify. */
	finalize(opts: { sourceId: string; uploadId: string; rootName: string; userId: string }): void {
		const source = this.resolveSource(opts.sourceId);
		const now = Date.now();
		for (const t of this.trackedImports.values()) {
			if (t.uploadId === opts.uploadId) t.finalizedAt = now;
		}
		this.ensureImportPolling();
		this.libraryJobs.enqueueScan(source.id, `Upload: ${opts.rootName}`);
		this.events.emit(WsEvent.UPLOAD_COMPLETED, {
			uploadId: opts.uploadId,
			sourceId: source.id,
			rootName: opts.rootName,
			ok: true,
			userId: opts.userId,
		});
	}

	/**
	 * Resolve finalized uploads: emit `upload:imported` with the movie id once
	 * the file's movie_files row exists (watcher or scan), or with null once the
	 * scan finished without it (skipped: too short, extra, …) or it timed out.
	 */
	private ensureImportPolling(): void {
		if (this.importTimer) return;
		this.importTimer = setInterval(() => this.pollImports(), IMPORT_POLL_MS);
		this.importTimer.unref?.();
	}

	private pollImports(): void {
		const now = Date.now();
		const finalized: [string, TrackedImport & { finalizedAt: number }][] = [];
		for (const [target, t] of this.trackedImports) {
			if (t.finalizedAt)
				finalized.push([target, t as TrackedImport & { finalizedAt: number }]);
			else if (now - t.writtenAt >= UNFINALIZED_TTL_MS) this.trackedImports.delete(target);
		}

		// One movie_files lookup per tick (batched), not one per tracked file.
		const imported = new Map<string, string>();
		for (let i = 0; i < finalized.length; i += POLL_BATCH) {
			const paths = finalized.slice(i, i + POLL_BATCH).map(([target]) => target);
			const rows = this.database.db
				.select({ filePath: movieFiles.filePath, movieId: movieFiles.movieId })
				.from(movieFiles)
				.where(inArray(movieFiles.filePath, paths))
				.all();
			for (const r of rows) imported.set(r.filePath, r.movieId);
		}

		for (const [target, t] of finalized) {
			const movieId = imported.get(target) ?? null;
			const expired =
				(t.deadline != null && now >= t.deadline) ||
				now - t.finalizedAt >= IMPORT_TIMEOUT_MS;
			if (!movieId && !expired) continue;
			this.trackedImports.delete(target);
			const payload: UploadImportedEvent = {
				uploadId: t.uploadId,
				relativePath: t.relativePath,
				movieId,
			};
			this.events.emit(WsEvent.UPLOAD_IMPORTED, payload);
		}
		if (this.trackedImports.size === 0 && this.importTimer) {
			clearInterval(this.importTimer);
			this.importTimer = null;
		}
	}

	/** When a scanned-in movie matches an uploaded path, stamp uploaded_by. */
	private async attributeUpload(data: { movieId?: string }): Promise<void> {
		const movieId = data?.movieId;
		if (!movieId || this.pendingUploaders.size === 0) return;
		this.prunePending();

		const files = this.database.db
			.select({ filePath: movieFiles.filePath })
			.from(movieFiles)
			.where(eq(movieFiles.movieId, movieId))
			.all();

		for (const f of files) {
			const hit = this.pendingUploaders.get(path.resolve(f.filePath));
			if (hit) {
				this.database.db
					.update(movies)
					.set({ uploadedBy: hit.userId })
					.where(eq(movies.id, movieId))
					.run();
				this.pendingUploaders.delete(path.resolve(f.filePath));
				return;
			}
		}
	}

	private prunePending(): void {
		const cutoff = Date.now() - ATTRIBUTION_TTL_MS;
		for (const [key, val] of this.pendingUploaders) {
			if (val.at < cutoff) this.pendingUploaders.delete(key);
		}
	}
}
