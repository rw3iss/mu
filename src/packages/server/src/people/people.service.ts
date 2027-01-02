import { nowISO, slugifyPersonName } from '@mu/shared';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../database/database.service.js';
import {
	movieMetadata,
	movies,
	type NewPerson,
	type Person,
	people,
} from '../database/schema/index.js';
import { JobManagerService } from '../jobs/job-manager.service.js';
import {
	type TmdbPersonCombinedCredits,
	type TmdbPersonDetails,
	TmdbProvider,
} from '../metadata/providers/tmdb.provider.js';
import { directorStubsFromTmdb, seedPersonStubs } from './person-stubs.js';

/**
 * Namespaced person key — the stable identifier used by URLs, cast
 * lists, and favorites. Format:
 *   - `tmdb:287`     when we have a TMDB person id
 *   - `name:brad-pitt`  fallback for name-only people
 *
 * The frontend operates on these strings directly so favorite checks
 * stay O(1) without a server roundtrip per cast row.
 */
export type PersonKey = string;

interface ParsedKey {
	source: 'tmdb' | 'name';
	id: string;
}

export interface PersonView {
	id: string;
	key: PersonKey;
	name: string;
	tmdbId: number | null;
	imdbId: string | null;
	profileUrl: string | null;
	birthday: string | null;
	placeOfBirth: string | null;
	deathday: string | null;
	biography: string | null;
	knownForDepartment: string | null;
	gender: number | null;
	popularity: number | null;
	alsoKnownAs: string[];
	knownForMovies: PersonCreditView[];
	/** True when TMDB was searched and has no match for this name. */
	notFound: boolean;
}

export interface PersonCreditView {
	tmdbId: number;
	title: string;
	year: number | null;
	posterUrl: string | null;
	character?: string | null;
	job?: string | null;
	department?: string | null;
	mediaType: 'movie' | 'tv';
	movieId?: string | null;
	/** TMDB rating + vote count taken from the combined-credits
	 * response. For credits that resolve to a library movie we
	 * prefer the local row's richer numbers (IMDB rating). */
	tmdbRating?: number | null;
	tmdbVotes?: number | null;
	imdbRating?: number | null;
}

const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';

const STALE_AFTER_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

/**
 * Max credits stored per person. Generous on purpose — the point is to hold a
 * person's whole filmography, not a recent slice. Only the most prolific people
 * come near this.
 */
const KNOWN_FOR_LIMIT = 250;

/**
 * Bumped whenever `deriveKnownFor` changes shape/selection. A cached row built
 * by an older version is treated as stale so it re-fetches immediately, instead
 * of serving a truncated filmography until the 14-day TTL expires.
 *   1 → (implicit) year-desc, capped at 24
 *   2 → full filmography up to KNOWN_FOR_LIMIT
 *   3 → TV credits take their year from first_air_date
 */
const CREDITS_VERSION = 3;

/** Movie credits carry release_date, TV credits first_air_date. */
function creditYear(c: { release_date?: string | null; first_air_date?: string | null }) {
	const d = c.release_date || c.first_air_date;
	return d ? Number.parseInt(d.slice(0, 4), 10) || null : null;
}

/** Person-name slug for `name:` keys; shared with the client (accents folded). */
export const slugifyName = slugifyPersonName;

/** How long a "not found on TMDB" result is trusted before a new search. */
const NOT_FOUND_RETRY_MS = 7 * 24 * 60 * 60 * 1000;

export function personKey(opts: { tmdbId?: number | null; name?: string | null }): PersonKey {
	if (opts.tmdbId) return `tmdb:${opts.tmdbId}`;
	if (opts.name) return `name:${slugifyName(opts.name)}`;
	return 'name:unknown';
}

export function parsePersonKey(key: string): ParsedKey | null {
	const idx = key.indexOf(':');
	if (idx < 0) return null;
	const source = key.slice(0, idx);
	const id = key.slice(idx + 1);
	if (source !== 'tmdb' && source !== 'name') return null;
	if (!id) return null;
	return { source, id };
}

/** Background job: TMDB ids for library directors + retry of not-found names. */
export const RESOLVE_MISSING_PEOPLE_JOB = 'people-resolve-missing';

@Injectable()
export class PeopleService implements OnModuleInit {
	constructor(
		private readonly database: DatabaseService,
		private readonly tmdb: TmdbProvider,
		private readonly jobs: JobManagerService,
	) {}

	onModuleInit(): void {
		this.jobs.registerHandler(RESOLVE_MISSING_PEOPLE_JOB, async (_job, helpers) =>
			this.resolveMissing((pct) => helpers.reportProgress(pct)),
		);
	}

	enqueueResolveMissing(): { jobId: string } {
		const jobId = this.jobs.enqueue({
			type: RESOLVE_MISSING_PEOPLE_JOB,
			label: 'Resolve missing people info',
			payload: {},
			priority: 40,
		});
		return { jobId };
	}

	/**
	 * Resolve a person by their namespaced key. Returns a cached DB
	 * row if fresh, otherwise fetches from TMDB, upserts, and returns.
	 * Returns null when the key references an unknown TMDB id with no
	 * fallback. For `name:` keys without a TMDB match we still
	 * upsert a minimal row so favoriting works.
	 */
	async getOrFetch(key: string): Promise<PersonView | null> {
		const parsed = parsePersonKey(key);
		if (!parsed) return null;

		const existing = this.findByExternalId(key);
		if (existing && !this.isStale(existing)) {
			return this.toView(existing);
		}
		// A row that already knows its TMDB id (ingest stub, or a stale cache)
		// refreshes by id — no name guessing.
		if (existing?.tmdbId) {
			const upserted = await this.fetchAndUpsertFromTmdb(existing.tmdbId, key);
			return this.toView(upserted ?? existing);
		}

		if (parsed.source === 'tmdb') {
			const tmdbId = Number.parseInt(parsed.id, 10);
			if (!Number.isFinite(tmdbId)) return null;
			const upserted = await this.fetchAndUpsertFromTmdb(tmdbId, key);
			return upserted ? this.toView(upserted) : existing ? this.toView(existing) : null;
		}

		// name:<slug> without a TMDB id. A recent "not found" is trusted.
		if (existing && this.notFoundAt(existing) > Date.now() - NOT_FOUND_RETRY_MS) {
			return this.toView(existing);
		}
		const resolved = await this.resolveNameKey(parsed.id, existing?.name ?? null);
		if (resolved.tmdbId) {
			const upserted = await this.fetchAndUpsertFromTmdb(resolved.tmdbId, key);
			if (upserted) return this.toView(upserted);
		}
		return this.toView(this.markNotFound(key, resolved.name));
	}

	/**
	 * Find the TMDB id for a `name:<slug>` key. Order:
	 *  1. the library — a cast credit carries its TMDB id; a director or
	 *     writer credit is matched in that movie's TMDB crew (cached);
	 *  2. TMDB person search with the real name (from the library when
	 *     known), accepting only a result whose slug is the same.
	 * Returns the best display name found, even without an id.
	 */
	async resolveNameKey(
		slug: string,
		knownName: string | null,
	): Promise<{ tmdbId: number | null; name: string }> {
		const credit = this.findLibraryCredit(slug);
		const name = credit?.name ?? knownName ?? slug.replace(/-/g, ' ');
		if (credit?.tmdbId) return { tmdbId: credit.tmdbId, name };
		if (credit?.movieTmdbId) {
			const details = await this.tmdb.getMovieDetails(credit.movieTmdbId);
			const crew = details?.credits?.crew ?? [];
			const hit = crew.find((c) => slugifyName(c.name ?? '') === slug);
			if (hit?.id) return { tmdbId: hit.id, name: hit.name ?? name };
		}
		const results = (await this.tmdb.searchPerson(name)) ?? [];
		const hit = results.find((r) => slugifyName(r.name) === slug);
		return { tmdbId: hit?.id ?? null, name: hit?.name ?? name };
	}

	/**
	 * A library credit whose name slugs to `slug`: cast (with its TMDB id),
	 * else a director / writer (with the movie's TMDB id). The name LIKE
	 * pre-filter uses the longest slug word, so the JSON scan stays small.
	 */
	private findLibraryCredit(
		slug: string,
	): { name: string; tmdbId: number | null; movieTmdbId: number | null } | null {
		const word = slug.split('-').sort((a, b) => b.length - a.length)[0];
		if (!word || word.length < 2) return null;
		const like = `%${word}%`;
		const rows = this.database.db
			.select({
				movieTmdbId: movies.tmdbId,
				directors: movieMetadata.directors,
				writers: movieMetadata.writers,
				cast: movieMetadata.cast,
			})
			.from(movieMetadata)
			.innerJoin(movies, eq(movies.id, movieMetadata.movieId))
			.where(
				sql`(${movieMetadata.directors} LIKE ${like} OR ${movieMetadata.writers} LIKE ${like} OR ${movieMetadata.cast} LIKE ${like})`,
			)
			.limit(50)
			.all();
		const parse = (v: string | null): unknown[] => {
			try {
				const a = JSON.parse(v ?? '[]');
				return Array.isArray(a) ? a : [];
			} catch {
				return [];
			}
		};
		let crewHit: { name: string; tmdbId: null; movieTmdbId: number | null } | null = null;
		for (const r of rows) {
			for (const c of parse(r.cast) as { name?: string; tmdbId?: number }[]) {
				if (c?.name && slugifyName(c.name) === slug) {
					return { name: c.name, tmdbId: c.tmdbId ?? null, movieTmdbId: r.movieTmdbId };
				}
			}
			if (crewHit?.movieTmdbId) continue;
			for (const n of [...parse(r.directors), ...parse(r.writers)]) {
				const nm = typeof n === 'string' ? n : (n as { name?: string })?.name;
				if (nm && slugifyName(nm) === slug) {
					crewHit = { name: nm, tmdbId: null, movieTmdbId: r.movieTmdbId };
					break;
				}
			}
		}
		return crewHit;
	}

	/** When the last TMDB search for this row found nothing (0 = never). */
	private notFoundAt(row: Person): number {
		if (row.tmdbId || !row.metadata) return 0;
		try {
			const t = Date.parse(JSON.parse(row.metadata)?.notFoundAt ?? '');
			return Number.isFinite(t) ? t : 0;
		} catch {
			return 0;
		}
	}

	/** Store / update a name-only row and stamp it "not found on TMDB". */
	private markNotFound(key: string, name: string): Person {
		const row = this.upsertMinimal({ externalId: key, name });
		const now = nowISO();
		this.database.db
			.update(people)
			.set({ name, metadata: JSON.stringify({ notFoundAt: now }), updatedAt: now })
			.where(eq(people.id, row.id))
			.run();
		return this.findByExternalId(key) ?? row;
	}

	/**
	 * Admin repair: record TMDB ids for every library director that has no
	 * person row with an id yet (from each movie's TMDB crew — cached, no
	 * person calls), then retry every "not found" name row. Full person
	 * records are still fetched lazily when a page opens.
	 */
	async resolveMissing(onProgress?: (pct: number) => void): Promise<{
		moviesChecked: number;
		stubsAdded: number;
		retried: number;
		stillMissing: number;
	}> {
		const known = new Set(
			this.database.db
				.select({ key: people.externalId })
				.from(people)
				.where(sql`${people.tmdbId} IS NOT NULL`)
				.all()
				.map((r) => r.key),
		);
		const rows = this.database.db
			.select({ movieTmdbId: movies.tmdbId, directors: movieMetadata.directors })
			.from(movieMetadata)
			.innerJoin(movies, eq(movies.id, movieMetadata.movieId))
			.where(sql`${movies.tmdbId} IS NOT NULL AND ${movieMetadata.directors} IS NOT NULL`)
			.all();
		const todo = rows.filter((r) => {
			try {
				const names = JSON.parse(r.directors ?? '[]') as unknown[];
				return names.some((n) => {
					const nm = typeof n === 'string' ? n : (n as { name?: string })?.name;
					return !!nm && !known.has(`name:${slugifyName(nm)}`);
				});
			} catch {
				return false;
			}
		});
		let stubsAdded = 0;
		for (let i = 0; i < todo.length; i++) {
			const details = await this.tmdb.getMovieDetails(todo[i]!.movieTmdbId!);
			const stubs = directorStubsFromTmdb(details);
			stubsAdded += seedPersonStubs(this.database, stubs);
			for (const s of stubs) known.add(`name:${slugifyName(s.name)}`);
			onProgress?.(((i + 1) / Math.max(1, todo.length)) * 80);
		}

		const missing = this.database.db
			.select()
			.from(people)
			.where(sql`${people.tmdbId} IS NULL AND ${people.source} = 'name'`)
			.all();
		let stillMissing = 0;
		for (let i = 0; i < missing.length; i++) {
			const row = missing[i]!;
			const parsed = parsePersonKey(row.externalId);
			if (!parsed || parsed.id === 'unknown') continue;
			const resolved = await this.resolveNameKey(parsed.id, row.name);
			if (resolved.tmdbId) {
				await this.fetchAndUpsertFromTmdb(resolved.tmdbId, row.externalId);
			} else {
				this.markNotFound(row.externalId, resolved.name);
				stillMissing++;
			}
			onProgress?.(80 + ((i + 1) / Math.max(1, missing.length)) * 20);
		}
		return { moviesChecked: todo.length, stubsAdded, retried: missing.length, stillMissing };
	}

	/**
	 * Bulk lookup used by /favorites — given an array of internal
	 * people.id values, returns rows keyed by id.
	 */
	getByIds(ids: string[]): Map<string, Person> {
		const map = new Map<string, Person>();
		if (ids.length === 0) return map;
		const rows = this.database.db.select().from(people).where(inArray(people.id, ids)).all();
		for (const row of rows) map.set(row.id, row);
		return map;
	}

	/**
	 * TMDB ids of a person's best-known **movie** credits, for people with no
	 * film in the library (Discover person seeds). Credits in the person's
	 * main department come first (directors: Director jobs; actors: roles),
	 * then by TMDB vote count. Empty when the key has no TMDB filmography.
	 */
	async topExternalMovieTmdbIds(key: string, limit = 3): Promise<number[]> {
		const view = await this.getOrFetch(key);
		if (!view) return [];
		const dept = (view.knownForDepartment ?? '').toLowerCase();
		const inDept = (c: PersonCreditView) =>
			dept === 'acting'
				? c.character != null
				: dept === 'directing'
					? c.job === 'Director'
					: dept
						? (c.department ?? '').toLowerCase() === dept
						: true;
		const ranked = view.knownForMovies
			.filter((c) => c.mediaType === 'movie' && c.tmdbId)
			.sort(
				(a, b) =>
					Number(inDept(b)) - Number(inDept(a)) ||
					(b.tmdbVotes ?? 0) - (a.tmdbVotes ?? 0),
			);
		const out: number[] = [];
		for (const c of ranked) {
			if (!out.includes(c.tmdbId)) out.push(c.tmdbId);
			if (out.length >= limit) break;
		}
		return out;
	}

	/**
	 * Resolve a set of person keys (`tmdb:N` / `name:slug`) to **local
	 * movie ids** for credits already in the library. Used by the
	 * Discover endpoint as the canonical bridge between a favorited
	 * person and the recommender's seed input — the recommender only
	 * accepts in-library movie ids, so this hides the people→films
	 * lookup + library cross-ref behind a single call.
	 *
	 * Per-person budget defaults to 4 so a user with many favorite
	 * people doesn't dilute the seed centroid into noise.
	 */
	async resolveOwnedMovieIds(
		keys: string[],
		perPersonLimit: number = 4,
	): Promise<{ movieIds: string[]; unresolvedKeys: string[] }> {
		const movieIds: string[] = [];
		const unresolved: string[] = [];
		const seen = new Set<string>();

		for (const key of keys) {
			const view = await this.getOrFetch(key);
			if (!view || view.knownForMovies.length === 0) {
				unresolved.push(key);
				continue;
			}
			const movieCredits = view.knownForMovies.filter(
				(c) => c.mediaType === 'movie' && c.tmdbId,
			);
			if (movieCredits.length === 0) {
				unresolved.push(key);
				continue;
			}
			const tmdbIds = movieCredits.map((c) => c.tmdbId);
			const owned = this.database.db
				.select({ id: movies.id, tmdbId: movies.tmdbId })
				.from(movies)
				.where(inArray(movies.tmdbId, tmdbIds))
				.all();
			if (owned.length === 0) {
				unresolved.push(key);
				continue;
			}
			const ownedByTmdb = new Map<number, string>();
			for (const o of owned) if (o.tmdbId) ownedByTmdb.set(o.tmdbId, o.id);

			let added = 0;
			for (const c of movieCredits) {
				if (added >= perPersonLimit) break;
				const id = ownedByTmdb.get(c.tmdbId);
				if (id && !seen.has(id)) {
					movieIds.push(id);
					seen.add(id);
					added += 1;
				}
			}
		}
		return { movieIds, unresolvedKeys: unresolved };
	}

	/**
	 * Ensure a person row exists for the given external reference.
	 * Used by Favorites when adding from a cast row — we may have
	 * just the cast member's name + tmdbId, and need a stable
	 * people.id to point the favorite at.
	 */
	async ensureExists(input: {
		tmdbId?: number | null;
		name?: string | null;
		profileUrl?: string | null;
		role?: string | null;
	}): Promise<Person | null> {
		const key = personKey(input);
		const existing = this.findByExternalId(key);
		if (existing) return existing;

		if (input.tmdbId) {
			const upserted = await this.fetchAndUpsertFromTmdb(input.tmdbId, key);
			if (upserted) return upserted;
		}
		if (!input.name) return null;
		return this.upsertMinimal({
			externalId: key,
			name: input.name,
			profileUrl: input.profileUrl ?? null,
			knownForDepartment: input.role ?? null,
		});
	}

	findByExternalId(externalId: string): Person | null {
		return (
			this.database.db.select().from(people).where(eq(people.externalId, externalId)).get() ??
			null
		);
	}

	toView(row: Person): PersonView {
		let knownFor: PersonCreditView[] = [];
		let alsoKnownAs: string[] = [];
		if (row.metadata) {
			try {
				const parsed = JSON.parse(row.metadata);
				if (Array.isArray(parsed?.knownForMovies)) knownFor = parsed.knownForMovies;
				if (Array.isArray(parsed?.alsoKnownAs)) alsoKnownAs = parsed.alsoKnownAs;
			} catch {}
		}
		if (row.alsoKnownAs && alsoKnownAs.length === 0) {
			try {
				alsoKnownAs = JSON.parse(row.alsoKnownAs) ?? [];
			} catch {}
		}

		// Enrich credits with library-row data when available: attach
		// `movieId` so the card links to the local detail page instead
		// of a TMDB stub, and prefer the local row's richer ratings
		// (IMDB rating, more authoritative TMDB vote counts) over what
		// the credits payload alone provides.
		knownFor = this.enrichCreditsWithLibrary(knownFor);

		return {
			id: row.id,
			key: row.externalId,
			name: row.name,
			tmdbId: row.tmdbId,
			imdbId: row.imdbId,
			profileUrl: row.profileUrl,
			birthday: row.birthday,
			placeOfBirth: row.placeOfBirth,
			deathday: row.deathday,
			biography: row.biography,
			knownForDepartment: row.knownForDepartment,
			gender: row.gender,
			popularity: row.popularity,
			alsoKnownAs,
			knownForMovies: knownFor,
			notFound: this.notFoundAt(row) > 0,
		};
	}

	/**
	 * Single batched query joining each credit's `tmdbId` against the
	 * library + movie_metadata. For matches: set `movieId` and overwrite
	 * rating fields with the local row's (which carries IMDB data the
	 * TMDB credits payload doesn't). Misses pass through unchanged.
	 */
	private enrichCreditsWithLibrary(credits: PersonCreditView[]): PersonCreditView[] {
		const tmdbIds = credits
			.filter((c) => c.mediaType === 'movie' && typeof c.tmdbId === 'number')
			.map((c) => c.tmdbId);
		if (tmdbIds.length === 0) return credits;

		const rows = this.database.db
			.select({
				id: movies.id,
				tmdbId: movies.tmdbId,
				source: movies.source,
				tmdbRating: movieMetadata.tmdbRating,
				tmdbVotes: movieMetadata.tmdbVotes,
				imdbRating: movieMetadata.imdbRating,
			})
			.from(movies)
			.leftJoin(movieMetadata, eq(movies.id, movieMetadata.movieId))
			.where(inArray(movies.tmdbId, tmdbIds))
			.all();
		if (rows.length === 0) return credits;

		// Only real library rows count as "owned". Bookmark/external stubs
		// (source !== 'library') share the movies table but are NOT in the
		// library — the movie detail page treats them as a preview
		// (isPreview = source != null && source !== 'library'), so the "Known
		// For" card must match: leaving `movieId` unset shows the "Not in
		// library" badge and links via the tmdb: key (same stub, read-only).
		const isLibraryRow = (source: string | null) => source == null || source === 'library';

		const byTmdb = new Map<number, (typeof rows)[number]>();
		for (const r of rows) {
			if (r.tmdbId == null) continue;
			const prev = byTmdb.get(r.tmdbId);
			// Prefer a genuine library row over a stub when both exist.
			if (!prev || (isLibraryRow(r.source) && !isLibraryRow(prev.source))) {
				byTmdb.set(r.tmdbId, r);
			}
		}

		return credits.map((c) => {
			const hit = c.tmdbId != null ? byTmdb.get(c.tmdbId) : undefined;
			if (!hit || !isLibraryRow(hit.source)) return c;
			return {
				...c,
				movieId: hit.id,
				tmdbRating: hit.tmdbRating ?? c.tmdbRating ?? null,
				tmdbVotes: hit.tmdbVotes ?? c.tmdbVotes ?? null,
				imdbRating: hit.imdbRating ?? c.imdbRating ?? null,
			};
		});
	}

	private isStale(row: Person): boolean {
		if (!row.fetchedAt) return true;
		const fetched = Date.parse(row.fetchedAt);
		if (!Number.isFinite(fetched)) return true;
		// A row cached by an older credits format is stale regardless of age —
		// otherwise everyone keeps their truncated 24-credit list for up to two
		// weeks after this ships.
		if (this.creditsVersionOf(row) < CREDITS_VERSION) return true;
		return Date.now() - fetched > STALE_AFTER_MS;
	}

	/** Credits-format version stamped into the cached metadata blob (0 = pre-versioning). */
	private creditsVersionOf(row: Person): number {
		if (!row.metadata) return 0;
		try {
			const parsed = JSON.parse(row.metadata);
			const v = Number(parsed?.creditsVersion);
			return Number.isFinite(v) ? v : 0;
		} catch {
			return 0;
		}
	}

	private async fetchAndUpsertFromTmdb(
		tmdbId: number,
		externalId?: string,
	): Promise<Person | null> {
		const [details, credits] = await Promise.all([
			this.tmdb.getPersonDetails(tmdbId),
			this.tmdb.getPersonCombinedCredits(tmdbId),
		]);
		if (!details) return null;
		return this.upsertFromTmdb(details, credits, externalId);
	}

	private upsertFromTmdb(
		details: TmdbPersonDetails,
		credits: TmdbPersonCombinedCredits | null,
		externalIdOverride?: string,
	): Person | null {
		const externalId = externalIdOverride ?? `tmdb:${details.id}`;
		const existing = this.findByExternalId(externalId);
		const now = nowISO();

		const knownForMovies = this.deriveKnownFor(credits);
		const metadata: Record<string, unknown> = {
			knownForMovies,
			alsoKnownAs: details.also_known_as ?? [],
			creditsVersion: CREDITS_VERSION,
		};

		const profileUrl = details.profile_path
			? `${TMDB_IMAGE_BASE}/w500${details.profile_path}`
			: null;

		const values: NewPerson = {
			id: existing?.id ?? crypto.randomUUID(),
			externalId,
			source: 'tmdb',
			tmdbId: details.id,
			imdbId: details.imdb_id ?? details.external_ids?.imdb_id ?? null,
			name: details.name,
			profileUrl,
			birthday: details.birthday ?? null,
			placeOfBirth: details.place_of_birth ?? null,
			deathday: details.deathday ?? null,
			biography: details.biography ?? null,
			knownForDepartment: details.known_for_department ?? null,
			gender: details.gender ?? null,
			popularity: details.popularity ?? null,
			alsoKnownAs: JSON.stringify(details.also_known_as ?? []),
			metadata: JSON.stringify(metadata),
			fetchedAt: now,
			createdAt: existing?.createdAt ?? now,
			updatedAt: now,
		};

		if (existing) {
			this.database.db.update(people).set(values).where(eq(people.id, existing.id)).run();
		} else {
			this.database.db.insert(people).values(values).run();
		}
		return this.findByExternalId(externalId);
	}

	private upsertMinimal(input: {
		externalId: string;
		name: string;
		profileUrl?: string | null;
		knownForDepartment?: string | null;
	}): Person {
		const existing = this.findByExternalId(input.externalId);
		const now = nowISO();
		if (existing) return existing;
		const values: NewPerson = {
			id: crypto.randomUUID(),
			externalId: input.externalId,
			source: input.externalId.startsWith('tmdb:') ? 'tmdb' : 'name',
			tmdbId: input.externalId.startsWith('tmdb:')
				? Number.parseInt(input.externalId.slice(5), 10) || null
				: null,
			imdbId: null,
			name: input.name,
			profileUrl: input.profileUrl ?? null,
			birthday: null,
			placeOfBirth: null,
			deathday: null,
			biography: null,
			knownForDepartment: input.knownForDepartment ?? null,
			gender: null,
			popularity: null,
			alsoKnownAs: null,
			metadata: null,
			fetchedAt: null,
			createdAt: now,
			updatedAt: now,
		};
		this.database.db.insert(people).values(values).run();
		return this.findByExternalId(input.externalId)!;
	}

	private deriveKnownFor(credits: TmdbPersonCombinedCredits | null): PersonCreditView[] {
		if (!credits) return [];
		const all: PersonCreditView[] = [];
		const ratingOf = (v?: number) =>
			typeof v === 'number' && v > 0 ? Math.round(v * 10) / 10 : null;
		const votesOf = (v?: number) => (typeof v === 'number' && v > 0 ? v : null);
		for (const c of credits.cast ?? []) {
			if (!c.id) continue;
			all.push({
				tmdbId: c.id,
				title: c.title ?? c.name ?? 'Untitled',
				year: creditYear(c),
				posterUrl: c.poster_path ? `${TMDB_IMAGE_BASE}/w342${c.poster_path}` : null,
				character: c.character ?? null,
				mediaType: c.media_type,
				tmdbRating: ratingOf(c.vote_average),
				tmdbVotes: votesOf(c.vote_count),
			});
		}
		for (const c of credits.crew ?? []) {
			if (!c.id) continue;
			// Dedupe: prefer existing cast credit for same tmdbId.
			if (all.some((x) => x.tmdbId === c.id && x.mediaType === c.media_type)) continue;
			all.push({
				tmdbId: c.id,
				title: c.title ?? c.name ?? 'Untitled',
				year: creditYear(c),
				posterUrl: c.poster_path ? `${TMDB_IMAGE_BASE}/w342${c.poster_path}` : null,
				job: c.job ?? null,
				department: c.department ?? null,
				mediaType: c.media_type,
				tmdbRating: ratingOf(c.vote_average),
				tmdbVotes: votesOf(c.vote_count),
			});
		}
		// Keep the person's WHOLE filmography (up to a generous cap) rather than
		// the 24 most recent credits. The old `sort(year desc).slice(0, 24)`
		// silently dropped everything older — a prolific actor's page showed only
		// the last few years, so classics (and library movies!) went missing.
		//
		// If someone genuinely exceeds the cap, rank by vote count so the cut
		// keeps the notable work instead of whatever happens to be newest. The
		// client re-sorts (year / title / rating / votes) and filters anyway, so
		// this ordering only decides what SURVIVES, not what's displayed first.
		if (all.length > KNOWN_FOR_LIMIT) {
			all.sort((a, b) => (b.tmdbVotes ?? 0) - (a.tmdbVotes ?? 0));
			all.length = KNOWN_FOR_LIMIT;
		}
		all.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
		return all;
	}

	/**
	 * Federated-search helper: returns library people hits normalized
	 * to the PersonSearchHit shape used by FederatedPeopleSearchService.
	 */
	async searchPeopleForFederation(query: string): Promise<
		Array<{
			personKey: string;
			tmdbId?: number;
			name: string;
			profileUrl?: string;
			role?: string;
			sources: Array<'local'>;
			isOwned: boolean;
			matchScore: number;
		}>
	> {
		const q = `%${query.toLowerCase()}%`;
		const rows = this.database.db
			.select({
				externalId: people.externalId,
				tmdbId: people.tmdbId,
				name: people.name,
				profileUrl: people.profileUrl,
				knownForDepartment: people.knownForDepartment,
			})
			.from(people)
			.where(sql`lower(${people.name}) like ${q}`)
			.limit(25)
			.all();
		const credits = this.searchLibraryCredits(q);
		const creditKeys = new Set(credits.map((c) => c.personKey));
		const creditByKey = new Map(credits.map((c) => [c.personKey, c]));

		type Hit = Awaited<ReturnType<PeopleService['searchPeopleForFederation']>>[number];
		const out: Hit[] = rows.map((r) => {
			const credit = creditByKey.get(r.externalId);
			return {
				personKey: r.externalId,
				tmdbId: r.tmdbId ?? undefined,
				name: r.name,
				profileUrl: r.profileUrl ?? credit?.profileUrl,
				role: r.knownForDepartment ?? credit?.role,
				sources: ['local'] as Array<'local'>,
				// "In library" = has a credit on a library movie; a person page
				// row alone (visited once) does not count.
				isOwned: creditKeys.has(r.externalId),
				matchScore: 0,
			};
		});
		const seen = new Set(out.map((o) => o.personKey));
		for (const c of credits) {
			if (seen.has(c.personKey)) continue;
			seen.add(c.personKey);
			out.push({ ...c, sources: ['local'], isOwned: true, matchScore: 0 });
		}
		return out;
	}

	/**
	 * Cast members and directors of library movies whose name matches the
	 * LIKE pattern, most credits first. Cast lives as JSON on
	 * `movie_metadata`, so most of these people have no `people` row yet.
	 */
	private searchLibraryCredits(likePattern: string): Array<{
		personKey: string;
		tmdbId?: number;
		name: string;
		profileUrl?: string;
		role?: string;
	}> {
		const rows = this.database.db.all<{
			name: string;
			tmdbId: number | null;
			profileUrl: string | null;
			role: string;
			n: number;
		}>(sql`
			SELECT MAX(name) AS name, MAX(tmdb_id) AS tmdbId, MAX(profile_url) AS profileUrl, MAX(role) AS role, COUNT(*) AS n FROM (
				SELECT trim(CASE WHEN j.type = 'object' THEN json_extract(j.value, '$.name') ELSE j.value END) AS name,
					CASE WHEN j.type = 'object' THEN CAST(json_extract(j.value, '$.tmdbId') AS INTEGER) END AS tmdb_id,
					CASE WHEN j.type = 'object' THEN json_extract(j.value, '$.profileUrl') END AS profile_url,
					'Acting' AS role
				FROM ${movieMetadata} mm
				JOIN ${movies} m ON m.id = mm.movie_id AND m.source = 'library'
				, json_each(CASE WHEN json_valid(mm.cast_members) THEN mm.cast_members ELSE '[]' END) j
				UNION ALL
				SELECT trim(j.value), NULL, NULL, 'Directing'
				FROM ${movieMetadata} mm
				JOIN ${movies} m ON m.id = mm.movie_id AND m.source = 'library'
				, json_each(CASE WHEN json_valid(mm.directors) THEN mm.directors ELSE '[]' END) j
				WHERE j.type = 'text'
			)
			WHERE name IS NOT NULL AND name <> '' AND lower(name) LIKE ${likePattern}
			GROUP BY lower(name)
			ORDER BY n DESC
			LIMIT 25
		`);
		return rows.map((r) => ({
			personKey: personKey({
				tmdbId: r.tmdbId && r.tmdbId > 0 ? r.tmdbId : null,
				name: r.name,
			}),
			tmdbId: r.tmdbId && r.tmdbId > 0 ? r.tmdbId : undefined,
			name: r.name,
			profileUrl: r.profileUrl ?? undefined,
			role: r.role,
		}));
	}
}
