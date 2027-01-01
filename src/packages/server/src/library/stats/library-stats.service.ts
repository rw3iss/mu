import type { LibraryStatPerson, LibraryStatRange, LibraryStatRow, LibraryStats } from '@mu/shared';
import {
	CAST_LEAD_DEPTH,
	classifyGroupType,
	normalizeGenres,
	RESOLUTION_BUCKETS,
	resolutionBucket,
	slugifyPersonName,
} from '@mu/shared';
import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { parseJsonArray } from '../../common/json-fields.js';
import { DatabaseService } from '../../database/database.service.js';

/** How often the cache checks whether the library changed. */
const FINGERPRINT_CHECK_MS = 30_000;
const PEOPLE_LIMIT = 100;
const TAG_LIMIT = 60;
const MIN_YEAR = 1870;

interface MovieRow {
	id: string;
	year: number | null;
	runtime: number | null;
	language: string | null;
	country: string | null;
	contentRating: string | null;
	addedAt: string;
	tmdbId: number | null;
	muRating: number | null;
	parentGroupId: string | null;
	parentGroupType: string | null;
	hasMeta: number;
	genres: string | null;
	cast: string | null;
	directors: string | null;
	writers: string | null;
	studios: string | null;
	keywords: string | null;
	imdbRating: number | null;
	tmdbRating: number | null;
	budget: number | null;
}

/** Counts distinct titles per key, keeping a display label and extras. */
class TitleCounter<E = undefined> {
	private readonly map = new Map<string, { label: string; titles: Set<string>; extra?: E }>();

	add(key: string, label: string, titleKey: string, extra?: E): void {
		let entry = this.map.get(key);
		if (!entry) {
			entry = { label, titles: new Set(), extra };
			this.map.set(key, entry);
		} else if (extra !== undefined && entry.extra === undefined) {
			entry.extra = extra;
		}
		entry.titles.add(titleKey);
	}

	entries(): { key: string; label: string; count: number; extra?: E }[] {
		return [...this.map.entries()].map(([key, e]) => ({
			key,
			label: e.label,
			count: e.titles.size,
			extra: e.extra,
		}));
	}

	top(limit: number): { key: string; label: string; count: number; extra?: E }[] {
		return this.entries()
			.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
			.slice(0, limit);
	}

	get size(): number {
		return this.map.size;
	}
}

/**
 * Library statistics for `GET /library/stats`. Built in one pass over the
 * library's movies + metadata (~3k rows, a few hundred ms) and cached until a
 * cheap fingerprint (movie / metadata / file / play counts and last-updated
 * times) changes.
 *
 * Counting rules (kept in line with the movie-list filters, so each stats
 * link opens a matching Library view):
 *  - A *title* is one movie, or one whole series / collection (episodes
 *    collapse into the parent group); movies sharing a TMDB id count once.
 *  - Genres are normalized across providers (`normalizeGenres`).
 *  - Cast entries without a TMDB id join the person with the same name when
 *    that name maps to exactly one id.
 *  - Years outside 1870 … next year are ignored.
 */
@Injectable()
export class LibraryStatsService {
	private readonly logger = new Logger('LibraryStats');
	private cache: { stats: LibraryStats; fingerprint: string; checkedAt: number } | null = null;
	private building: Promise<LibraryStats> | null = null;

	constructor(private readonly database: DatabaseService) {}

	async get(): Promise<LibraryStats> {
		const now = Date.now();
		if (this.cache && now - this.cache.checkedAt < FINGERPRINT_CHECK_MS)
			return this.cache.stats;
		const fingerprint = this.fingerprint();
		if (this.cache && this.cache.fingerprint === fingerprint) {
			this.cache.checkedAt = now;
			return this.cache.stats;
		}
		if (!this.building) {
			this.building = Promise.resolve()
				.then(() => {
					const started = Date.now();
					const stats = this.build();
					this.logger.debug(`Built library stats in ${Date.now() - started}ms`);
					this.cache = { stats, fingerprint, checkedAt: Date.now() };
					return stats;
				})
				.finally(() => {
					this.building = null;
				});
		}
		return this.building;
	}

	private fingerprint(): string {
		const row = this.database.db.get<{ fp: string }>(sql`
			SELECT
				(SELECT count(*) || ':' || coalesce(max(updated_at), '') FROM movies) || '|' ||
				(SELECT count(*) || ':' || coalesce(max(updated_at), '') FROM movie_metadata) || '|' ||
				(SELECT count(*) || ':' || coalesce(max(added_at), '') FROM movie_files) || '|' ||
				(SELECT count(*) || ':' || coalesce(max(last_played_at), '') FROM play_history) AS fp
		`);
		return row?.fp ?? '';
	}

	private build(): LibraryStats {
		const db = this.database.db;
		const rows = db.all<MovieRow>(sql`
			SELECT m.id, m.year, m.runtime_minutes AS runtime, m.language, m.country,
				m.content_rating AS contentRating, m.added_at AS addedAt, m.tmdb_id AS tmdbId,
				m.mu_rating AS muRating,
				pg.id AS parentGroupId, pg.group_type AS parentGroupType,
				(mm.id IS NOT NULL) AS hasMeta, mm.genres, mm.cast_members AS "cast", mm.directors,
				mm.writers, mm.production_companies AS studios, mm.keywords,
				COALESCE(mm.imdb_rating, ir.average_rating) AS imdbRating,
				NULLIF(mm.tmdb_rating, 0) AS tmdbRating, mm.budget
			FROM movies m
			LEFT JOIN movie_groups sg ON sg.id = m.group_id
			LEFT JOIN movie_groups pg ON pg.id = COALESCE(sg.parent_group_id, sg.id)
			LEFT JOIN movie_metadata mm ON mm.movie_id = m.id
			LEFT JOIN imdb_ratings ir ON ir.tconst = m.imdb_id
			WHERE m.source IS NULL OR m.source = 'library'
		`);

		const maxYear = new Date().getFullYear() + 1;
		const titleKeyOf = new Map<string, string>();
		const titles = new Set<string>();
		const series = new Set<string>();
		const collections = new Set<string>();

		const years = new TitleCounter();
		const genres = new TitleCounter();
		const studios = new TitleCounter();
		const keywords = new TitleCounter();
		const languages = new TitleCounter();
		const countries = new TitleCounter();
		const contentRatings = new TitleCounter();
		const addedByMonth = new TitleCounter();
		const directors = new TitleCounter<{ profileUrl: string | null }>();
		const writers = new TitleCounter<{ profileUrl: string | null }>();
		const castTop5 = new TitleCounter<{ profileUrl: string | null; filter: string }>();
		const castTop10 = new TitleCounter<{ profileUrl: string | null; filter: string }>();
		const castAll = new TitleCounter<{ profileUrl: string | null; filter: string }>();
		const runtimeTitles = new Map<string, number>();
		const ratingTitles = {
			imdb: new Map<string, number>(),
			tmdb: new Map<string, number>(),
			mu: new Map<string, number>(),
		};

		const coverage = {
			metadata: 0,
			cast: 0,
			directors: 0,
			genres: 0,
			writers: 0,
			studios: 0,
			keywords: 0,
			year: 0,
			runtime: 0,
			language: 0,
			country: 0,
			contentRating: 0,
			budget: 0,
			imdbRating: 0,
		};
		let runtimeMinutes = 0;

		// Cast entries with no TMDB id: map name → id when the name is unique.
		const nameIds = new Map<string, Set<number>>();
		const parsedCast = new Map<
			string,
			{ name: string; tmdbId: number | null; profileUrl: string | null }[]
		>();
		for (const r of rows) {
			const list = parseJsonArray<unknown>(r.cast)
				.map((c) => {
					if (typeof c === 'string')
						return { name: c.trim(), tmdbId: null, profileUrl: null };
					if (c && typeof c === 'object') {
						const o = c as { name?: unknown; tmdbId?: unknown; profileUrl?: unknown };
						const name = typeof o.name === 'string' ? o.name.trim() : '';
						const id = Number(o.tmdbId);
						return {
							name,
							tmdbId: Number.isFinite(id) && id > 0 ? id : null,
							profileUrl: typeof o.profileUrl === 'string' ? o.profileUrl : null,
						};
					}
					return { name: '', tmdbId: null, profileUrl: null };
				})
				.filter((c) => c.name);
			parsedCast.set(r.id, list);
			for (const c of list) {
				if (c.tmdbId == null) continue;
				const k = c.name.toLowerCase();
				let ids = nameIds.get(k);
				if (!ids) nameIds.set(k, (ids = new Set()));
				ids.add(c.tmdbId);
			}
		}

		const languageName = displayNames('language');
		const regionName = displayNames('region');

		for (const r of rows) {
			const titleKey = r.parentGroupId
				? `g:${r.parentGroupId}`
				: r.tmdbId
					? `t:${r.tmdbId}`
					: `m:${r.id}`;
			titleKeyOf.set(r.id, titleKey);
			titles.add(titleKey);
			if (r.parentGroupId) {
				(classifyGroupType(r.parentGroupType) === 'collection' ? collections : series).add(
					r.parentGroupId,
				);
			}

			if (r.hasMeta) coverage.metadata++;
			if (r.year && r.year >= MIN_YEAR && r.year <= maxYear) {
				coverage.year++;
				years.add(String(r.year), String(r.year), titleKey);
			}
			if (r.runtime && r.runtime > 0) {
				coverage.runtime++;
				runtimeMinutes += r.runtime;
				// A title's runtime = its longest part, so a series lands once.
				runtimeTitles.set(titleKey, Math.max(runtimeTitles.get(titleKey) ?? 0, r.runtime));
			}
			if (r.budget && r.budget > 0) coverage.budget++;
			if (r.imdbRating != null) {
				coverage.imdbRating++;
				ratingTitles.imdb.set(titleKey, r.imdbRating);
			}
			if (r.tmdbRating != null) ratingTitles.tmdb.set(titleKey, r.tmdbRating);
			if (r.muRating != null) ratingTitles.mu.set(titleKey, r.muRating);

			const lang = (r.language ?? '').trim();
			if (lang) coverage.language++;
			languages.add(
				lang.toLowerCase(),
				lang ? labelWithCode(languageName(lang), lang) : 'Unknown',
				titleKey,
			);
			const country = (r.country ?? '').trim();
			if (country) coverage.country++;
			countries.add(
				country.toUpperCase(),
				country ? labelWithCode(regionName(country), country) : 'Unknown',
				titleKey,
			);
			const cert = (r.contentRating ?? '').trim();
			if (cert) coverage.contentRating++;
			contentRatings.add(cert.toLowerCase(), cert || 'Unknown', titleKey);
			if (r.addedAt) {
				const month = r.addedAt.slice(0, 7);
				addedByMonth.add(month, month, titleKey);
			}

			const g = normalizeGenres(parseJsonArray<unknown>(r.genres));
			if (g.length) coverage.genres++;
			for (const name of g) genres.add(name.toLowerCase(), name, titleKey);

			for (const [list, counter, field] of [
				[r.studios, studios, 'studios'],
				[r.keywords, keywords, 'keywords'],
			] as const) {
				const values = stringList(list);
				if (values.length) coverage[field]++;
				for (const v of values) counter.add(v.toLowerCase(), v, titleKey);
			}
			for (const [list, counter, field] of [
				[r.directors, directors, 'directors'],
				[r.writers, writers, 'writers'],
			] as const) {
				const values = stringList(list);
				if (values.length) coverage[field]++;
				for (const v of values)
					counter.add(`name:${slugifyPersonName(v)}`, v, titleKey, { profileUrl: null });
			}

			const cast = parsedCast.get(r.id) ?? [];
			if (cast.length) coverage.cast++;
			cast.forEach((c, billing) => {
				let id = c.tmdbId;
				if (id == null) {
					const ids = nameIds.get(c.name.toLowerCase());
					if (ids?.size === 1) id = [...ids][0] ?? null;
				}
				const key = id != null ? `tmdb:${id}` : `name:${slugifyPersonName(c.name)}`;
				const extra = {
					profileUrl: c.profileUrl,
					filter: id != null ? String(id) : c.name,
				};
				castAll.add(key, c.name, titleKey, extra);
				if (billing < 10) castTop10.add(key, c.name, titleKey, extra);
				if (billing < CAST_LEAD_DEPTH) castTop5.add(key, c.name, titleKey, extra);
			});
		}

		const files = this.fileStats(titleKeyOf);
		const people = new Set([
			...castAll.entries().map((e) => e.key),
			...directors.entries().map((e) => e.key),
		]).size;

		const toRows = (c: TitleCounter<unknown>, limit?: number): LibraryStatRow[] =>
			(limit ? c.top(limit) : c.top(Number.MAX_SAFE_INTEGER)).map(
				({ key, label, count }) => ({
					key,
					label,
					count,
				}),
			);
		const castRows = (c: TitleCounter<{ profileUrl: string | null; filter: string }>) =>
			c.top(PEOPLE_LIMIT).map<LibraryStatPerson>((e) => ({
				personKey: e.key,
				filter: e.extra?.filter ?? e.label,
				name: e.label,
				count: e.count,
				profileUrl: e.extra?.profileUrl ?? null,
			}));
		const crewRows = (c: TitleCounter<{ profileUrl: string | null }>) =>
			c.top(PEOPLE_LIMIT).map<LibraryStatPerson>((e) => ({
				personKey: e.key,
				filter: e.label,
				name: e.label,
				count: e.count,
			}));

		const yearRows = years
			.entries()
			.map((e) => ({ year: Number(e.key), count: e.count }))
			.sort((a, b) => a.year - b.year);
		const decadeMap = new Map<number, Set<string>>();
		for (const r of rows) {
			if (!r.year || r.year < MIN_YEAR || r.year > maxYear) continue;
			const d = Math.floor(r.year / 10) * 10;
			let s = decadeMap.get(d);
			if (!s) decadeMap.set(d, (s = new Set()));
			s.add(titleKeyOf.get(r.id)!);
		}

		return {
			generatedAt: new Date().toISOString(),
			totals: {
				movies: rows.length,
				titles: titles.size,
				series: series.size,
				collections: collections.size,
				withMetadata: coverage.metadata,
				runtimeMinutes,
				fileBytes: files.bytes,
				fileSeconds: files.seconds,
				files: files.count,
				people,
			},
			years: yearRows,
			decades: [...decadeMap.entries()]
				.map(([decade, s]) => ({ decade, count: s.size }))
				.sort((a, b) => a.decade - b.decade),
			genres: toRows(genres),
			cast: { top5: castRows(castTop5), top10: castRows(castTop10), all: castRows(castAll) },
			directors: crewRows(directors),
			writers: crewRows(writers),
			studios: toRows(studios, TAG_LIMIT),
			keywords: toRows(keywords, TAG_LIMIT),
			languages: toRows(languages, TAG_LIMIT),
			countries: toRows(countries, TAG_LIMIT),
			contentRatings: toRows(contentRatings),
			runtimes: rangeBuckets(runtimeTitles, RUNTIME_BUCKETS),
			ratings: {
				imdb: rangeBuckets(ratingTitles.imdb, RATING_BUCKETS),
				tmdb: rangeBuckets(ratingTitles.tmdb, RATING_BUCKETS),
				mu: rangeBuckets(ratingTitles.mu, RATING_BUCKETS),
			},
			addedByMonth: addedByMonth
				.entries()
				.map(({ key, label, count }) => ({ key, label, count }))
				.sort((a, b) => a.key.localeCompare(b.key)),
			files: files.rows,
			mostWatched: this.mostWatched(),
			coverage: coverage as Record<string, number>,
		};
	}

	private fileStats(titleKeyOf: Map<string, string>) {
		const files = this.database.db.all<{
			movieId: string;
			resolution: string | null;
			codecVideo: string | null;
			codecAudio: string | null;
			hdr: number | null;
			size: number | null;
			seconds: number | null;
		}>(sql`
			SELECT movie_id AS movieId, resolution, codec_video AS codecVideo, codec_audio AS codecAudio,
				hdr, file_size AS size, duration_seconds AS seconds
			FROM movie_files
		`);
		const resolutions = new TitleCounter();
		const videoCodecs = new TitleCounter();
		const audioCodecs = new TitleCounter();
		const hdr = new TitleCounter();
		let bytes = 0;
		let seconds = 0;
		let count = 0;
		for (const f of files) {
			const titleKey = titleKeyOf.get(f.movieId);
			if (!titleKey) continue; // bookmark or orphan
			count++;
			bytes += f.size ?? 0;
			seconds += f.seconds ?? 0;
			const bucket = resolutionBucket(f.resolution);
			const b = RESOLUTION_BUCKETS.find((x) => x.key === bucket);
			if (b) resolutions.add(b.key, b.label, titleKey);
			const vc = (f.codecVideo ?? '').trim().toLowerCase();
			if (vc) videoCodecs.add(vc, vc.toUpperCase(), titleKey);
			const ac = (f.codecAudio ?? '').trim().toLowerCase();
			if (ac) audioCodecs.add(ac, ac.toUpperCase(), titleKey);
			if (f.hdr) hdr.add('true', 'HDR', titleKey);
			else hdr.add('false', 'SDR', titleKey);
		}
		const rows = (c: TitleCounter) =>
			c
				.top(Number.MAX_SAFE_INTEGER)
				.map(({ key, label, count: n }) => ({ key, label, count: n }));
		const order = RESOLUTION_BUCKETS.map((b) => b.key);
		return {
			bytes,
			seconds,
			count,
			rows: {
				resolutions: rows(resolutions).sort(
					(a, b) => order.indexOf(a.key) - order.indexOf(b.key),
				),
				videoCodecs: rows(videoCodecs),
				audioCodecs: rows(audioCodecs),
				hdr: rows(hdr),
			},
		};
	}

	private mostWatched() {
		return this.database.db.all<{
			movieId: string;
			title: string;
			year: number | null;
			posterUrl: string | null;
			plays: number;
			viewers: number;
		}>(sql`
			SELECT m.id AS movieId, m.title, m.year, m.poster_url AS posterUrl,
				SUM(COALESCE(ph.play_count, 1)) AS plays, COUNT(DISTINCT ph.user_id) AS viewers
			FROM play_history ph
			JOIN movies m ON m.id = ph.entity_id
			WHERE ph.entity_type = 'movie' AND (m.source IS NULL OR m.source = 'library')
			GROUP BY m.id
			ORDER BY viewers DESC, plays DESC, m.title
			LIMIT 25
		`);
	}
}

const RUNTIME_BUCKETS: [string, number | null, number | null][] = [
	['Under 90 min', null, 89],
	['90–119 min', 90, 119],
	['120–149 min', 120, 149],
	['150–179 min', 150, 179],
	['3 hours or more', 180, null],
];

/** Rating buckets: min inclusive, max exclusive (matches `maxRating`). */
const RATING_BUCKETS: [string, number | null, number | null][] = [
	['Below 5', null, 5],
	['5–6', 5, 6],
	['6–7', 6, 7],
	['7–8', 7, 8],
	['8–9', 8, 9],
	['9 and up', 9, null],
];

function rangeBuckets(
	values: Map<string, number>,
	buckets: [string, number | null, number | null][],
): LibraryStatRange[] {
	const out = buckets.map(([label, min, max]) => ({ label, min, max, count: 0 }));
	const isRating = buckets === RATING_BUCKETS;
	for (const v of values.values()) {
		const b = out.find(
			(x) =>
				(x.min == null || v >= x.min) &&
				(x.max == null || (isRating ? v < x.max : v <= x.max)),
		);
		if (b) b.count++;
	}
	return out;
}

function stringList(raw: string | null): string[] {
	return parseJsonArray<unknown>(raw)
		.filter((v): v is string => typeof v === 'string')
		.map((v) => v.trim())
		.filter(Boolean);
}

function displayNames(type: 'language' | 'region'): (code: string) => string | null {
	let names: Intl.DisplayNames | null = null;
	try {
		names = new Intl.DisplayNames(['en'], { type });
	} catch {
		names = null;
	}
	return (code) => {
		try {
			return names?.of(type === 'region' ? code.toUpperCase() : code.toLowerCase()) ?? null;
		} catch {
			return null;
		}
	};
}

function labelWithCode(name: string | null, code: string): string {
	return name && name.toLowerCase() !== code.toLowerCase() ? name : code;
}
