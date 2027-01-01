import { LIBRARY_URL_FILTER_PARAMS, type LibraryUrlFilterParam } from '@mu/shared';
import type { LibraryFilters } from './library.state';

/**
 * Library filters ↔ URL query params (`/library?genre=Drama&director=…`).
 * The Library page reads these on load and writes them back on every filter
 * change, so filtered views are shareable and the Stats page can link into
 * them. Param names match the `GET /movies` query (`@mu/shared`
 * `LIBRARY_URL_FILTER_PARAMS`).
 */

/** Params kept in `LibraryFilters` fields of their own. */
const FIELD_PARAMS = new Set<LibraryUrlFilterParam>([
	'genre',
	'genreMode',
	'yearFrom',
	'yearTo',
	'minRating',
	'minVotes',
	'minRuntime',
	'maxRuntime',
]);

/** Display-only params: shown in the filter chips, never sent to the API. */
export const DISPLAY_ONLY_PARAMS = ['castName'] as const;

export type AttrParam =
	| Exclude<
			LibraryUrlFilterParam,
			| 'genre'
			| 'genreMode'
			| 'yearFrom'
			| 'yearTo'
			| 'minRating'
			| 'minVotes'
			| 'minRuntime'
			| 'maxRuntime'
	  >
	| (typeof DISPLAY_ONLY_PARAMS)[number];

export const ATTR_PARAMS: AttrParam[] = [
	...(LIBRARY_URL_FILTER_PARAMS.filter((p) => !FIELD_PARAMS.has(p)) as AttrParam[]),
	...DISPLAY_ONLY_PARAMS,
];

const num = (v: string | null): number | null => {
	if (v == null || v.trim() === '') return null;
	const n = Number(v);
	return Number.isFinite(n) ? n : null;
};

/** Filters named in a query string, or null when it names none. */
export function filtersFromSearch(search: string): Partial<LibraryFilters> | null {
	const p = new URLSearchParams(search);
	if (!LIBRARY_URL_FILTER_PARAMS.some((k) => p.has(k))) return null;
	const attrs: LibraryFilters['attrs'] = {};
	for (const k of ATTR_PARAMS) {
		const v = p.get(k);
		if (v != null && v.trim() !== '') attrs[k] = v.trim();
	}
	return {
		genres: (p.get('genre') ?? '')
			.split(',')
			.map((g) => g.trim())
			.filter(Boolean),
		genreMode: p.get('genreMode') === 'and' ? 'and' : 'or',
		yearMin: num(p.get('yearFrom')),
		yearMax: num(p.get('yearTo')),
		minRating: num(p.get('minRating')),
		minVotes: num(p.get('minVotes')),
		runtimeMin: num(p.get('minRuntime')),
		runtimeMax: num(p.get('maxRuntime')),
		attrs,
	};
}

/** Write the filters into `url` (removing the ones that are not set). */
export function writeFiltersToUrl(url: URL, f: LibraryFilters): void {
	const sp = url.searchParams;
	for (const k of [...LIBRARY_URL_FILTER_PARAMS, ...DISPLAY_ONLY_PARAMS]) sp.delete(k);
	if (f.genres.length) sp.set('genre', f.genres.join(','));
	if (f.genres.length > 1 && f.genreMode === 'and') sp.set('genreMode', 'and');
	const set = (k: string, v: number | null) => {
		if (v != null) sp.set(k, String(v));
	};
	set('yearFrom', f.yearMin);
	set('yearTo', f.yearMax);
	set('minRating', f.minRating);
	set('minVotes', f.minVotes);
	set('minRuntime', f.runtimeMin);
	set('maxRuntime', f.runtimeMax);
	for (const k of ATTR_PARAMS) {
		const v = f.attrs[k];
		if (v) sp.set(k, v);
	}
}

/** Replace the current URL's filter params (no navigation). */
export function syncFiltersToUrl(f: LibraryFilters): void {
	if (typeof window === 'undefined') return;
	const url = new URL(window.location.href);
	writeFiltersToUrl(url, f);
	url.searchParams.delete('page');
	window.history.replaceState(null, '', url.toString());
}

/** `/library?…` link for a set of filter params (skips empty values). */
export function libraryFilterHref(
	params: Partial<Record<LibraryUrlFilterParam | AttrParam, string | number | boolean | null>>,
): string {
	const sp = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) {
		if (v === null || v === undefined || v === '') continue;
		sp.set(k, String(v));
	}
	const qs = sp.toString();
	return qs ? `/library?${qs}` : '/library';
}

/** True when any filter (other than sort) is set. */
export function hasActiveFilters(f: LibraryFilters): boolean {
	return (
		f.genres.length > 0 ||
		f.yearMin != null ||
		f.yearMax != null ||
		f.minRating != null ||
		f.minVotes != null ||
		f.runtimeMin != null ||
		f.runtimeMax != null ||
		Object.values(f.attrs).some(Boolean)
	);
}

/** Filter values with nothing set (sort is left alone). */
export const EMPTY_FILTERS: Omit<LibraryFilters, 'sortBy' | 'sortOrder'> = {
	genres: [],
	genreMode: 'or',
	yearMin: null,
	yearMax: null,
	minRating: null,
	minVotes: null,
	runtimeMin: null,
	runtimeMax: null,
	attrs: {},
};

export interface FilterChip {
	id: string;
	label: string;
	/** Filter changes that remove this chip. */
	clear: Partial<LibraryFilters>;
}

const languageNames = safeDisplayNames('language');
const regionNames = safeDisplayNames('region');

/** One chip per active filter, for the Library's active-filter row. */
export function describeFilters(f: LibraryFilters): FilterChip[] {
	const chips: FilterChip[] = [];
	for (const g of f.genres) {
		chips.push({
			id: `genre:${g}`,
			label: `Genre: ${g}`,
			clear: { genres: f.genres.filter((x) => x !== g) },
		});
	}
	const range = (name: string, min: number | null, max: number | null, unit = '') => {
		if (min == null && max == null) return null;
		if (min != null && max != null)
			return min === max ? `${name}: ${min}${unit}` : `${name}: ${min}–${max}${unit}`;
		return min != null ? `${name}: ${min}${unit}+` : `${name}: up to ${max}${unit}`;
	};
	const year = range('Year', f.yearMin, f.yearMax);
	if (year) chips.push({ id: 'year', label: year, clear: { yearMin: null, yearMax: null } });
	const runtime = range('Runtime', f.runtimeMin, f.runtimeMax, ' min');
	if (runtime)
		chips.push({
			id: 'runtime',
			label: runtime,
			clear: { runtimeMin: null, runtimeMax: null },
		});

	const a = f.attrs;
	const without = (...keys: AttrParam[]): Partial<LibraryFilters> => {
		const next = { ...a };
		for (const k of keys) delete next[k];
		return { attrs: next };
	};
	const source = a.ratingSource === 'mu' ? 'Mu' : a.ratingSource === 'tmdb' ? 'TMDB' : 'IMDb';
	if (f.minRating != null || a.maxRating) {
		const max = a.maxRating ? Number(a.maxRating) : null;
		const label =
			f.minRating != null && max != null
				? `${source} rating: ${f.minRating}–${max}`
				: f.minRating != null
					? `${source} rating: ${f.minRating}+`
					: `${source} rating: below ${max}`;
		chips.push({
			id: 'rating',
			label,
			clear: { minRating: null, ...without('maxRating', 'ratingSource') },
		});
	}
	if (f.minVotes != null)
		chips.push({ id: 'votes', label: `Votes: ${f.minVotes}+`, clear: { minVotes: null } });
	if (a.cast) {
		const who = a.castName || a.cast;
		const depth = a.castDepth ? ` (top ${a.castDepth} billed)` : '';
		chips.push({
			id: 'cast',
			label: `Cast: ${who}${depth}`,
			clear: without('cast', 'castDepth', 'castName'),
		});
	}
	const simple: [AttrParam, string, ((v: string) => string)?][] = [
		['director', 'Director'],
		['writer', 'Writer'],
		['studio', 'Studio'],
		['keyword', 'Keyword'],
		['language', 'Language', (v) => languageNames(v) ?? v],
		['country', 'Country', (v) => regionNames(v) ?? v],
		['contentRating', 'Rated'],
		[
			'resolution',
			'Resolution',
			(v) => (v.toLowerCase() === '4k' ? '4K' : v.toLowerCase() === 'sd' ? 'SD' : v),
		],
		['videoCodec', 'Video', (v) => v.toUpperCase()],
		['audioCodec', 'Audio', (v) => v.toUpperCase()],
		['hdr', 'HDR', (v) => (v === 'true' || v === '1' ? 'yes' : 'no')],
	];
	for (const [key, name, fmt] of simple) {
		const v = a[key];
		if (v) chips.push({ id: key, label: `${name}: ${fmt ? fmt(v) : v}`, clear: without(key) });
	}
	if (a.addedFrom || a.addedTo) {
		const label =
			a.addedFrom && a.addedFrom === a.addedTo
				? `Added: ${a.addedFrom}`
				: `Added: ${a.addedFrom ?? '…'} – ${a.addedTo ?? 'now'}`;
		chips.push({ id: 'added', label, clear: without('addedFrom', 'addedTo') });
	}
	return chips;
}

function safeDisplayNames(type: 'language' | 'region'): (code: string) => string | null {
	let names: Intl.DisplayNames | null = null;
	try {
		names = new Intl.DisplayNames(['en'], { type });
	} catch {
		names = null;
	}
	return (code) => {
		try {
			const out = names?.of(type === 'region' ? code.toUpperCase() : code.toLowerCase());
			return out && out.toLowerCase() !== code.toLowerCase() ? out : null;
		} catch {
			return null;
		}
	};
}
