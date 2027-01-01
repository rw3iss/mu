import { existsSync } from 'node:fs';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { movieFiles, movies } from '../../database/schema/index.js';
import type { JobHelpers } from '../../jobs/job.interface.js';
import { JobManagerService } from '../../jobs/job-manager.service.js';
import { SettingsService } from '../../settings/settings.service.js';
import { SubtitleService } from './subtitle.service.js';
import { SubtitleIngestionService } from './subtitle-ingestion.service.js';
import { SubtitleQuotaError, SubtitleSearchService } from './subtitle-search.service.js';
import { type SubtitleTrackRow, SubtitleTracksRepository } from './subtitle-tracks.repository.js';

export const SUBTITLE_REPAIR_JOB = 'subtitles-repair';
export const SUBTITLE_BACKFILL_JOB = 'subtitles-backfill';
const SCHEDULE_NAME = 'subtitles-backfill-tick';
const STATE_KEY = 'subtitles.backfill';
const TICK_MS = 3 * 60 * 60 * 1000;
const QUOTA_FALLBACK_MS = 24 * 60 * 60 * 1000;
const PAUSE_BETWEEN_MS = 1500;

/** Persisted progress of the English-subtitle backfill. */
export interface SubtitleBackfillState {
	/** Movie file ids still waiting for an English subtitle. */
	pending: string[];
	downloaded: number;
	/** Files with no English result at the providers. */
	notFound: number;
	/** Their ids: a repair run with `download` queues them again (new provider, new uploads). */
	notFoundIds: string[];
	failed: number;
	/** Provider quota is used up until this time (ISO). */
	quotaResetAt: string | null;
	lastRunAt: string | null;
	lastMessage: string | null;
}

const EMPTY_STATE: SubtitleBackfillState = {
	pending: [],
	downloaded: 0,
	notFound: 0,
	notFoundIds: [],
	failed: 0,
	quotaResetAt: null,
	lastRunAt: null,
	lastMessage: null,
};

const isEnglish = (lang?: string) => /^(en|eng|english)$/i.test((lang ?? '').trim());

/**
 * Repairs subtitle rows that point at embedded streams the file no longer
 * has (the MP4 conversion used to drop subtitle streams without updating
 * the row), and optionally backfills an English subtitle download for each
 * affected movie.
 *
 * The backfill is quota-aware: OpenSubtitles allows a few downloads per
 * day, so it downloads until the provider says the quota is used up, saves
 * the reset time, and a 3-hourly tick continues after the reset until the
 * pending list is empty.
 */
@Injectable()
export class SubtitleRepairService implements OnModuleInit {
	private readonly logger = new Logger(SubtitleRepairService.name);

	constructor(
		private readonly database: DatabaseService,
		private readonly jobs: JobManagerService,
		private readonly settings: SettingsService,
		private readonly subtitles: SubtitleService,
		private readonly tracksRepo: SubtitleTracksRepository,
		private readonly search: SubtitleSearchService,
		private readonly ingestion: SubtitleIngestionService,
	) {}

	onModuleInit(): void {
		this.jobs.registerHandler(SUBTITLE_REPAIR_JOB, (job, helpers) =>
			this.repair(helpers, Boolean((job.payload as { download?: boolean })?.download)),
		);
		this.jobs.registerHandler(SUBTITLE_BACKFILL_JOB, (_job, helpers) => this.backfill(helpers));
		this.jobs.schedule({
			name: SCHEDULE_NAME,
			intervalMs: TICK_MS,
			runImmediately: false,
			job: {
				type: SUBTITLE_BACKFILL_JOB,
				label: 'Download missing English subtitles',
				priority: 60,
			},
		});
	}

	getState(): SubtitleBackfillState {
		return {
			...EMPTY_STATE,
			...this.settings.get<Partial<SubtitleBackfillState>>(STATE_KEY, {}),
		};
	}

	private saveState(state: SubtitleBackfillState): void {
		this.settings.set(STATE_KEY, state);
	}

	enqueueRepair(download: boolean): { jobId: string } {
		const jobId = this.jobs.enqueue({
			type: SUBTITLE_REPAIR_JOB,
			label: download ? 'Repair subtitles + download missing English' : 'Repair subtitles',
			payload: { download },
			priority: 40,
		});
		return { jobId };
	}

	/**
	 * Drop stored embedded rows whose stream is missing from the file. With
	 * `download`, every repaired file that is left without an English track
	 * joins the backfill list, and a backfill run is queued.
	 */
	async repair(
		helpers: JobHelpers | null,
		download: boolean,
	): Promise<{ checked: number; repaired: number; queued: number }> {
		const files = this.tracksRepo
			.getAllFilesWithSubtitles()
			.filter((f) => (f.subtitleTracks ?? '').includes('"external":false'));
		let repaired = 0;
		const queue: string[] = [];

		for (let i = 0; i < files.length; i++) {
			const f = files[i]!;
			helpers?.reportProgress(Math.round((i / Math.max(1, files.length)) * 100));
			if (!existsSync(f.filePath)) continue;
			let streamCount: number;
			try {
				streamCount = (await this.subtitles.listEmbedded(f.filePath)).length;
			} catch {
				continue; // unreadable now; try again next run
			}
			const stored = this.tracksRepo.parseTracks(f.subtitleTracks);
			const embedded = stored.filter((t) => !t.external);
			if (embedded.every((t) => t.index < streamCount)) continue;

			const kept = embedded
				.filter((t) => t.index < streamCount)
				.sort((a, b) => a.index - b.index);
			const externals = stored.filter((t) => t.external);
			const rows: SubtitleTrackRow[] = [
				// Embedded rows keep their stream index (it drives extraction).
				...kept,
				...externals.map((t, j) => ({ ...t, index: kept.length + j })),
			];
			await this.tracksRepo.setTracks(f.id, rows);
			await this.subtitles.clearCache(f.id);
			repaired++;
			helpers?.setDetails(`Repaired ${repaired} of ${files.length} checked`);
			if (download && !rows.some((t) => isEnglish(t.language))) queue.push(f.id);
		}

		const prior = this.getState();
		if (download && (queue.length || prior.pending.length || prior.notFoundIds.length)) {
			const state = prior;
			const pending = new Set(state.pending);
			for (const id of queue) pending.add(id);
			// Retry earlier misses: a provider may have been down or added since.
			for (const id of state.notFoundIds) pending.add(id);
			this.saveState({ ...state, pending: [...pending], notFoundIds: [] });
			this.jobs.enqueue({
				type: SUBTITLE_BACKFILL_JOB,
				label: 'Download missing English subtitles',
				priority: 45,
			});
		}
		this.logger.log(
			`Subtitle repair: ${repaired} of ${files.length} files fixed, ${queue.length} queued for an English download`,
		);
		helpers?.reportProgress(100);
		return { checked: files.length, repaired, queued: queue.length };
	}

	/**
	 * Order the queue so the few daily downloads go where they matter most:
	 * non-English films first (subtitles needed to follow them), then by
	 * most recently played, then the rest.
	 */
	private prioritize(pending: string[]): string[] {
		if (pending.length < 2) return pending;
		const rows = this.database.db.all<{
			id: string;
			lang: string | null;
			played: string | null;
		}>(
			sql`SELECT f.id AS id, m.language AS lang,
				(SELECT max(ph.last_played_at) FROM play_history ph
					WHERE ph.entity_type = 'movie' AND ph.entity_id = m.id) AS played
			FROM movie_files f JOIN movies m ON m.id = f.movie_id`,
		);
		const info = new Map(rows.map((r) => [r.id, r]));
		const rank = (id: string) => {
			const r = info.get(id);
			const foreign = r?.lang && !isEnglish(r.lang) ? 0 : 1;
			return { foreign, played: r?.played ?? '' };
		};
		return [...pending].sort((a, b) => {
			const ra = rank(a);
			const rb = rank(b);
			return ra.foreign - rb.foreign || rb.played.localeCompare(ra.played);
		});
	}

	/** Download an English subtitle for each pending file until the quota runs out. */
	async backfill(helpers: JobHelpers | null): Promise<{ downloaded: number; left: number }> {
		const state = this.getState();
		if (state.pending.length === 0) return { downloaded: 0, left: 0 };
		// `quotaResetAt` is the OpenSubtitles quota. While it is used up, Subdl
		// (when it has a key) keeps going on its own.
		const subdl = this.search.hasSubdl();
		let osBlocked = !!state.quotaResetAt && Date.parse(state.quotaResetAt) > Date.now();
		if (osBlocked && !subdl) {
			helpers?.setDetails(`Waiting for the provider quota (resets ${state.quotaResetAt})`);
			return { downloaded: 0, left: state.pending.length };
		}
		if (!osBlocked) state.quotaResetAt = null;
		// Files only OpenSubtitles can serve while its quota is used up: kept
		// for the next run, in order.
		const deferred: string[] = [];
		state.lastRunAt = new Date().toISOString();
		state.pending = this.prioritize(state.pending);
		const total = state.pending.length;
		let downloadedNow = 0;

		while (state.pending.length) {
			const fileId = state.pending[0]!;
			helpers?.reportProgress(Math.round(((total - state.pending.length) / total) * 100));
			const row = this.database.db
				.select({
					id: movieFiles.id,
					filePath: movieFiles.filePath,
					subtitleTracks: movieFiles.subtitleTracks,
					available: movieFiles.available,
					title: movies.title,
					year: movies.year,
					imdbId: movies.imdbId,
					tmdbId: movies.tmdbId,
				})
				.from(movieFiles)
				.innerJoin(movies, eq(movies.id, movieFiles.movieId))
				.where(eq(movieFiles.id, fileId))
				.get();
			const hasEnglish = this.tracksRepo
				.parseTracks(row?.subtitleTracks ?? null)
				.some((t) => isEnglish(t.language));
			if (!row || !row.available || !existsSync(row.filePath) || hasEnglish) {
				state.pending.shift();
				continue;
			}

			helpers?.setDetails(`${row.title}: searching (${state.pending.length} left)`);
			let results: Awaited<ReturnType<SubtitleSearchService['search']>>;
			try {
				results = await this.search.search({
					title: row.title,
					imdbId: row.imdbId ?? undefined,
					tmdbId: row.tmdbId ?? undefined,
					year: row.year ?? undefined,
					filePath: row.filePath,
					language: 'en',
				});
			} catch (err) {
				state.failed++;
				state.lastMessage = `Search failed for ${row.title}: ${(err as Error).message}`;
				state.pending.shift();
				this.saveState(state);
				continue;
			}
			const english = results.filter((r) => isEnglish(r.language));
			const best = english
				.filter((r) => !(osBlocked && r.provider === 'opensubtitles'))
				.sort(
					(a, b) =>
						Number(!!b.hashMatch) - Number(!!a.hashMatch) ||
						// Subdl before OpenSubtitles: save the small OS quota.
						Number(b.provider === 'subdl') - Number(a.provider === 'subdl') ||
						Number(!!a.hearingImpaired) - Number(!!b.hearingImpaired) ||
						(b.downloads ?? 0) - (a.downloads ?? 0),
				)[0];
			if (!best && english.length > 0) {
				deferred.push(state.pending.shift()!);
				continue;
			}
			if (!best) {
				state.notFound++;
				state.notFoundIds.push(state.pending.shift()!);
				this.saveState(state);
				continue;
			}

			try {
				const dl = await this.search.downloadFromProvider(best.provider, best.fileId);
				const subFilePath = await this.ingestion.writeSidecar(
					row.filePath,
					'en',
					`.${dl.format}`,
					dl.data,
					this.ingestion.slugTag(best.releaseName),
				);
				await this.ingestion.registerExternal({
					fileId: row.id,
					filePath: row.filePath,
					subFilePath,
					lang: 'en',
					labelSuffix: 'Downloaded',
					sourceId: `${best.provider}:${best.fileId}`,
				});
				state.downloaded++;
				downloadedNow++;
				state.pending.shift();
				state.lastMessage = `Downloaded English subtitles for ${row.title}`;
				if (dl.remaining === 0) {
					state.quotaResetAt =
						dl.resetAt ?? new Date(Date.now() + QUOTA_FALLBACK_MS).toISOString();
					osBlocked = true;
					if (!subdl) {
						this.saveState(state);
						break;
					}
				}
			} catch (err) {
				if (err instanceof SubtitleQuotaError) {
					state.quotaResetAt =
						err.resetAt ?? new Date(Date.now() + QUOTA_FALLBACK_MS).toISOString();
					state.lastMessage = err.message;
					osBlocked = true;
					this.saveState(state);
					if (subdl) continue; // same file again, Subdl only
					break;
				}
				if (best.provider === 'subdl' && /\b429\b/.test((err as Error).message)) {
					// Subdl daily limit: stop; the next tick tries again.
					state.lastMessage = (err as Error).message;
					break;
				}
				state.failed++;
				state.lastMessage = `Download failed for ${row.title}: ${(err as Error).message}`;
				state.pending.shift();
			}
			this.saveState(state);
			await new Promise((r) => setTimeout(r, PAUSE_BETWEEN_MS));
		}

		state.pending.push(...deferred);
		this.saveState(state);
		this.logger.log(
			`Subtitle backfill: ${downloadedNow} downloaded, ${state.pending.length} left` +
				(state.quotaResetAt ? ` (quota resets ${state.quotaResetAt})` : ''),
		);
		return { downloaded: downloadedNow, left: state.pending.length };
	}
}
