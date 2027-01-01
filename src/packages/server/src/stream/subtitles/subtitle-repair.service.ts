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
import {
	SubtitleQuotaError,
	type SubtitleSearchOutcome,
	SubtitleSearchService,
} from './subtitle-search.service.js';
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

/**
 * External rows keep their index unless it collides with a kept embedded
 * index (or another external); colliding rows get the lowest free index.
 * Players remember a choice by index, so renumbering is kept to a minimum.
 */
function keepIndices(embedded: number[], externals: SubtitleTrackRow[]): SubtitleTrackRow[] {
	const taken = new Set(embedded);
	const keep = externals.map((t) => {
		if (taken.has(t.index)) return false;
		taken.add(t.index);
		return true;
	});
	let next = 0;
	return externals.map((t, i) => {
		if (keep[i]) return t;
		while (taken.has(next)) next++;
		taken.add(next);
		return { ...t, index: next };
	});
}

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
	/** A backfill run is in progress (only one runs at a time). */
	private running = false;
	/** Ids a repair queued while a backfill was running; the run merges them. */
	private readonly incoming = new Set<string>();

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
			// Embedded rows keep their stream index (it drives extraction).
			const rows: SubtitleTrackRow[] = [
				...kept,
				...keepIndices(
					kept.map((t) => t.index),
					stored.filter((t) => t.external),
				),
			];
			await this.tracksRepo.setTracks(f.id, rows);
			await this.subtitles.clearCache(f.id);
			repaired++;
			helpers?.setDetails(`Repaired ${repaired} of ${files.length} checked`);
			if (download && !rows.some((t) => isEnglish(t.language))) queue.push(f.id);
		}

		const prior = this.getState();
		if (download && this.running) {
			// A backfill owns the state right now: hand it the new ids (it merges
			// them into its run) instead of writing a state it would overwrite.
			// Retry earlier misses too: a provider may have been down or added since.
			for (const id of [...queue, ...prior.notFoundIds]) this.incoming.add(id);
		} else if (download && (queue.length || prior.pending.length || prior.notFoundIds.length)) {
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
		if (this.running) {
			helpers?.setDetails('Another subtitle backfill is already running');
			return { downloaded: 0, left: this.getState().pending.length };
		}
		this.running = true;
		try {
			return await this.runBackfill(helpers);
		} finally {
			this.running = false;
		}
	}

	/** Move ids queued by a repair during this run into the run's state. */
	private mergeIncoming(state: SubtitleBackfillState): void {
		if (this.incoming.size === 0) return;
		const pending = new Set(state.pending);
		for (const id of this.incoming) pending.add(id);
		state.notFoundIds = state.notFoundIds.filter((id) => !this.incoming.has(id));
		state.pending = [...pending];
		this.incoming.clear();
	}

	private async runBackfill(
		helpers: JobHelpers | null,
	): Promise<{ downloaded: number; left: number }> {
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
		// Mid-run saves include the deferred ids, so a crash can't drop them.
		const save = () => {
			const waiting = new Set(state.pending);
			this.saveState({
				...state,
				pending: [...state.pending, ...deferred.filter((id) => !waiting.has(id))],
			});
		};
		const pause = () => new Promise((r) => setTimeout(r, PAUSE_BETWEEN_MS));

		while (true) {
			this.mergeIncoming(state);
			if (!state.pending.length) break;
			const fileId = state.pending[0]!;
			helpers?.reportProgress(
				Math.round((Math.max(0, total - state.pending.length) / Math.max(total, 1)) * 100),
			);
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
			let outcome: SubtitleSearchOutcome;
			try {
				outcome = await this.search.searchDetailed({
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
				save();
				await pause();
				continue;
			}
			const { results, errors } = outcome;
			const subdlLimited = errors.find(
				(e) => e.provider === 'subdl' && /\b429\b/.test(e.message),
			);
			if (subdlLimited) {
				// Subdl rate limit: stop; the file stays pending for the next tick.
				state.lastMessage = `Subdl search limit reached: ${subdlLimited.message}`;
				break;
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
			if (!best && (english.length > 0 || errors.length > 0)) {
				// Only a blocked provider has it, or a provider failed: not a
				// real miss — keep it for the next run.
				deferred.push(state.pending.shift()!);
				if (errors.length) {
					state.lastMessage = `Search incomplete for ${row.title}: ${errors
						.map((e) => `${e.provider}: ${e.message}`)
						.join('; ')}`;
				}
				await pause();
				continue;
			}
			if (!best) {
				state.notFound++;
				state.notFoundIds.push(state.pending.shift()!);
				save();
				await pause();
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
						save();
						break;
					}
				}
			} catch (err) {
				if (err instanceof SubtitleQuotaError) {
					state.quotaResetAt =
						err.resetAt ?? new Date(Date.now() + QUOTA_FALLBACK_MS).toISOString();
					state.lastMessage = err.message;
					osBlocked = true;
					save();
					if (subdl) {
						await pause();
						continue; // same file again, Subdl only
					}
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
			save();
			await pause();
		}

		// No await between this merge and the end of the run: a repair that
		// starts later sees `running` false and writes the state itself.
		this.mergeIncoming(state);
		const waiting = new Set(state.pending);
		state.pending.push(...deferred.filter((id) => !waiting.has(id)));
		this.saveState(state);
		this.logger.log(
			`Subtitle backfill: ${downloadedNow} downloaded, ${state.pending.length} left` +
				(state.quotaResetAt ? ` (quota resets ${state.quotaResetAt})` : ''),
		);
		return { downloaded: downloadedNow, left: state.pending.length };
	}
}
