import type { MovieListQuery } from '@mu/shared';
import { genreRawLabels, RESOLUTION_BUCKETS } from '@mu/shared';
import { type SQL, sql } from 'drizzle-orm';
import { imdbRatings, movieMetadata, movies } from '../database/schema/index.js';

/**
 * Attribute filters for the movie list (`GET /movies`). Every condition is a
 * self-contained EXISTS / column test against the outer `movies` row, so the
 * same list works in the joined `findAll` path and the join-free interleaved
 * path. Each filter matches the way `LibraryStatsService` counts, so a stats
 * row and the Library link it opens agree.
 */
export function movieAttributeConditions(query: MovieListQuery): SQL[] {
	const q = query as MovieListQuery & Record<string, unknown>;
	const out: SQL[] = [];

	out.push(...genreConditions(query));

	const num = (v: unknown): number | null => {
		if (v == null || v === '') return null;
		const n = Number(v);
		return Number.isFinite(n) ? n : null;
	};
	const str = (v: unknown): string | null => {
		const s = v == null ? '' : String(v).trim();
		return s ? s : null;
	};

	// Ratings. `minRating` keeps the old behavior (unrated counts as 0);
	// `maxRating` is exclusive and never matches an unrated movie.
	const minRating = num(q.minRating);
	const maxRating = num(q.maxRating);
	if ((minRating != null && minRating > 0) || maxRating != null) {
		const expr = ratingExpression(String(q.ratingSource ?? 'imdb'));
		if (minRating != null && minRating > 0) out.push(sql`COALESCE(${expr}, 0) >= ${minRating}`);
		if (maxRating != null) out.push(sql`(${expr} IS NOT NULL AND ${expr} < ${maxRating})`);
	}

	const cast = str(q.cast);
	if (cast) {
		const depth = num(q.castDepth);
		const depthCond =
			depth != null && depth > 0 ? sql`AND j.key < ${Math.floor(depth)}` : sql``;
		const entryName = sql`lower(trim(CASE WHEN j.type = 'object' THEN json_extract(j.value, '$.name') ELSE j.value END))`;
		const castName = str(q.castName);
		let match: SQL;
		if (/^\d+$/.test(cast)) {
			const byId = sql`(j.type = 'object' AND json_extract(j.value, '$.tmdbId') = ${Number(cast)})`;
			// Stats fold id-less entries into a same-named TMDB person, so the
			// Library link (castName) must count them too.
			match = castName
				? sql`(${byId} OR ((j.type = 'text' OR COALESCE(CAST(json_extract(j.value, '$.tmdbId') AS INTEGER), 0) <= 0) AND ${entryName} = lower(${castName})))`
				: byId;
		} else {
			match = sql`${entryName} = lower(${cast})`;
		}
		out.push(sql`EXISTS (
			SELECT 1 FROM ${movieMetadata} mm, json_each(CASE WHEN json_valid(mm.cast_members) THEN mm.cast_members ELSE '[]' END) j
			WHERE mm.movie_id = ${movies.id} AND ${match} ${depthCond}
		)`);
	}

	for (const [param, column] of [
		['director', 'directors'],
		['writer', 'writers'],
		['studio', 'production_companies'],
		['keyword', 'keywords'],
	] as const) {
		const value = str(q[param]);
		if (!value) continue;
		const col = sql.raw(`mm.${column}`);
		out.push(sql`EXISTS (
			SELECT 1 FROM ${movieMetadata} mm, json_each(CASE WHEN json_valid(${col}) THEN ${col} ELSE '[]' END) j
			WHERE mm.movie_id = ${movies.id} AND j.type = 'text' AND lower(trim(j.value)) = lower(${value})
		)`);
	}

	const language = str(q.language);
	if (language) out.push(sql`lower(${movies.language}) = lower(${language})`);
	const country = str(q.country);
	if (country) out.push(sql`lower(${movies.country}) = lower(${country})`);
	const rating = str(q.contentRating);
	if (rating) out.push(sql`lower(${movies.contentRating}) = lower(${rating})`);

	const resolution = str(q.resolution)?.toLowerCase();
	const bucket = RESOLUTION_BUCKETS.find((b) => b.key === resolution);
	if (bucket) {
		out.push(sql`EXISTS (
			SELECT 1 FROM movie_files mf WHERE mf.movie_id = ${movies.id}
				AND CAST(mf.resolution AS INTEGER) >= ${bucket.min}
				AND CAST(mf.resolution AS INTEGER) < ${bucket.max}
		)`);
	}
	const videoCodec = str(q.videoCodec);
	if (videoCodec) {
		out.push(
			sql`EXISTS (SELECT 1 FROM movie_files mf WHERE mf.movie_id = ${movies.id} AND lower(mf.codec_video) = lower(${videoCodec}))`,
		);
	}
	const audioCodec = str(q.audioCodec);
	if (audioCodec) {
		out.push(
			sql`EXISTS (SELECT 1 FROM movie_files mf WHERE mf.movie_id = ${movies.id} AND lower(mf.codec_audio) = lower(${audioCodec}))`,
		);
	}
	const hdr = str(q.hdr);
	if (hdr === 'true' || hdr === '1') {
		out.push(
			sql`EXISTS (SELECT 1 FROM movie_files mf WHERE mf.movie_id = ${movies.id} AND mf.hdr = 1)`,
		);
	} else if (hdr === 'false' || hdr === '0') {
		out.push(
			sql`NOT EXISTS (SELECT 1 FROM movie_files mf WHERE mf.movie_id = ${movies.id} AND mf.hdr = 1)`,
		);
	}

	const addedFrom = normalizeDate(str(q.addedFrom), 'start');
	if (addedFrom) out.push(sql`substr(${movies.addedAt}, 1, 10) >= ${addedFrom}`);
	const addedTo = normalizeDate(str(q.addedTo), 'end');
	if (addedTo) out.push(sql`substr(${movies.addedAt}, 1, 10) <= ${addedTo}`);

	return out;
}

/**
 * Genre filter. `query.genre` may be a comma-separated list of canonical
 * genres; each also matches its provider aliases ("Science Fiction" matches
 * "Sci-Fi" and "Sci-Fi & Fantasy"). `genreMode` 'and' requires ALL.
 */
function genreConditions(query: MovieListQuery): SQL[] {
	const list = String(query.genre ?? '')
		.split(',')
		.map((g) => g.trim())
		.filter(Boolean);
	if (list.length === 0) return [];
	const tests = list.map((g) => {
		// Exact (case-insensitive) label match per JSON element — no LIKE, so
		// `%`/`_` in a label are literal and substrings never match.
		const labels = genreRawLabels(g).map((label) => sql`${label.trim().toLowerCase()}`);
		return sql`EXISTS (
			SELECT 1 FROM ${movieMetadata} mm, json_each(CASE WHEN json_valid(mm.genres) THEN mm.genres ELSE '[]' END) j
			WHERE mm.movie_id = ${movies.id}
				AND j.type = 'text'
				AND lower(trim(j.value)) IN (${sql.join(labels, sql`, `)})
		)`;
	});
	if (String(query.genreMode) === 'and' || tests.length === 1) return tests;
	return [sql`(${sql.join(tests, sql` OR `)})`];
}

function ratingExpression(source: string): SQL {
	if (source === 'mu') return sql`${movies.muRating}`;
	if (source === 'tmdb') {
		return sql`(SELECT NULLIF(mm.tmdb_rating, 0) FROM ${movieMetadata} mm WHERE mm.movie_id = ${movies.id})`;
	}
	return sql`COALESCE(
		(SELECT mm.imdb_rating FROM ${movieMetadata} mm WHERE mm.movie_id = ${movies.id}),
		(SELECT ${imdbRatings.averageRating} FROM ${imdbRatings} WHERE ${imdbRatings.tconst} = ${movies.imdbId})
	)`;
}

/** `YYYY-MM` or `YYYY-MM-DD` → a comparable `YYYY-MM-DD` bound. */
function normalizeDate(value: string | null, edge: 'start' | 'end'): string | null {
	if (!value) return null;
	if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
	if (/^\d{4}-\d{2}$/.test(value)) return `${value}-${edge === 'start' ? '01' : '31'}`;
	if (/^\d{4}$/.test(value)) return `${value}-${edge === 'start' ? '01-01' : '12-31'}`;
	return null;
}
