/**
 * Library statistics (`GET /library/stats`) and the label normalizers shared
 * by the stats builder and the movie-list filters, so a stats row and the
 * Library link it opens always count the same movies.
 */

/** One counted value. `key` is the filter value; `label` is for display. */
export interface LibraryStatRow {
	key: string;
	label: string;
	count: number;
}

/** A counted person (cast, director or writer). */
export interface LibraryStatPerson {
	/** Person page key: `tmdb:<id>` or `name:<slug>`. */
	personKey: string;
	/** Movie-list filter value for this person (TMDB id, else the name). */
	filter: string;
	name: string;
	count: number;
	profileUrl?: string | null;
}

/** A numeric range bucket (runtime, rating). */
export interface LibraryStatRange {
	label: string;
	min: number | null;
	max: number | null;
	count: number;
}

export interface LibraryStatMovie {
	movieId: string;
	title: string;
	year: number | null;
	posterUrl: string | null;
	plays: number;
	viewers: number;
}

export interface LibraryStats {
	generatedAt: string;
	/**
	 * Counts are of *titles*: a TV series or collection counts once (its
	 * episodes collapse), and movies with the same TMDB id count once.
	 */
	totals: {
		movies: number;
		titles: number;
		series: number;
		collections: number;
		withMetadata: number;
		runtimeMinutes: number;
		fileBytes: number;
		fileSeconds: number;
		files: number;
		people: number;
	};
	years: { year: number; count: number }[];
	decades: { decade: number; count: number }[];
	genres: LibraryStatRow[];
	/** Lead cast by billing depth: top 5 billed, top 10 billed, any billing. */
	cast: { top5: LibraryStatPerson[]; top10: LibraryStatPerson[]; all: LibraryStatPerson[] };
	directors: LibraryStatPerson[];
	writers: LibraryStatPerson[];
	studios: LibraryStatRow[];
	keywords: LibraryStatRow[];
	languages: LibraryStatRow[];
	countries: LibraryStatRow[];
	contentRatings: LibraryStatRow[];
	runtimes: LibraryStatRange[];
	ratings: { imdb: LibraryStatRange[]; tmdb: LibraryStatRange[]; mu: LibraryStatRange[] };
	/** `key` = `YYYY-MM`. */
	addedByMonth: LibraryStatRow[];
	files: {
		resolutions: LibraryStatRow[];
		videoCodecs: LibraryStatRow[];
		audioCodecs: LibraryStatRow[];
		hdr: LibraryStatRow[];
	};
	mostWatched: LibraryStatMovie[];
	/** Movies (not titles) that have each field. */
	coverage: Record<string, number>;
}

/** Cast billing depth used by the `castDepth` list filter and the stats. */
export const CAST_LEAD_DEPTH = 5;

/**
 * Providers label genres differently (TMDB TV: "Sci-Fi & Fantasy", OMDb:
 * "Sci-Fi"). Each raw label maps to one or more canonical genres.
 */
const GENRE_ALIASES: Record<string, string[]> = {
	'sci-fi': ['Science Fiction'],
	'science-fiction': ['Science Fiction'],
	'sci-fi & fantasy': ['Science Fiction', 'Fantasy'],
	'action & adventure': ['Action', 'Adventure'],
	'war & politics': ['War'],
	'film-noir': ['Film Noir'],
	'talk-show': ['Talk Show'],
	'reality-tv': ['Reality TV'],
	'game-show': ['Game Show'],
	kids: ['Family'],
};

/** Canonical genre names for one raw provider label. */
export function normalizeGenre(raw: string): string[] {
	const trimmed = raw.trim();
	if (!trimmed) return [];
	return GENRE_ALIASES[trimmed.toLowerCase()] ?? [trimmed];
}

/** Canonical, de-duplicated genres for a raw genre list. */
export function normalizeGenres(raw: readonly unknown[]): string[] {
	const out = new Set<string>();
	for (const g of raw) if (typeof g === 'string') for (const n of normalizeGenre(g)) out.add(n);
	return [...out];
}

/** Every raw label that counts as `canonical` (for the genre filter). */
export function genreRawLabels(canonical: string): string[] {
	const want = canonical.trim().toLowerCase();
	const labels = new Set<string>([canonical.trim()]);
	for (const [raw, targets] of Object.entries(GENRE_ALIASES)) {
		if (targets.some((t) => t.toLowerCase() === want)) labels.add(raw);
	}
	return [...labels];
}

/** Resolution buckets: filter key → inclusive min / exclusive max line count. */
export const RESOLUTION_BUCKETS: { key: string; label: string; min: number; max: number }[] = [
	{ key: '4k', label: '4K', min: 1800, max: 100000 },
	{ key: '1080p', label: '1080p', min: 1000, max: 1800 },
	{ key: '720p', label: '720p', min: 650, max: 1000 },
	{ key: 'sd', label: 'SD', min: 0, max: 650 },
];

/** Bucket key for a stored resolution label ("1080p", "404p"). */
export function resolutionBucket(resolution: string | null | undefined): string | null {
	const n = Number.parseInt(String(resolution ?? ''), 10);
	if (!Number.isFinite(n) || n <= 0) return null;
	return RESOLUTION_BUCKETS.find((b) => n >= b.min && n < b.max)?.key ?? null;
}

const displayNameCache = new Map<string, Intl.DisplayNames | null>();

/**
 * English name of a language or region code ("en" → "English", "US" →
 * "United States"), or null when unknown / the same as the code. Shared by
 * the stats builder and the Library filter chips so both label alike.
 */
export function displayCodeName(type: 'language' | 'region', code: string): string | null {
	const trimmed = code.trim();
	if (!trimmed) return null;
	let names = displayNameCache.get(type);
	if (names === undefined) {
		try {
			names = new Intl.DisplayNames(['en'], { type });
		} catch {
			names = null;
		}
		displayNameCache.set(type, names);
	}
	try {
		const out = names?.of(type === 'region' ? trimmed.toUpperCase() : trimmed.toLowerCase());
		return out && out.toLowerCase() !== trimmed.toLowerCase() ? out : null;
	} catch {
		return null;
	}
}
