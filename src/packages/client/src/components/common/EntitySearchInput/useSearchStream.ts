import type {
	MovieSearchHit,
	MusicSearchHit,
	PersonSearchHit,
	SearchEvent,
	SearchSource,
} from '@mu/shared';
import { useEffect, useRef, useState } from 'preact/hooks';
import { musicHitKey } from '@/utils/music-links';

export type SearchStreamType = 'movie' | 'person' | 'music';

type Hit<T extends SearchStreamType> = T extends 'movie'
	? MovieSearchHit
	: T extends 'person'
		? PersonSearchHit
		: MusicSearchHit;

const STREAM_PATH: Record<SearchStreamType, string> = {
	movie: 'movies',
	person: 'people',
	music: 'music',
};

/**
 * Alias keys for a music hit. The server re-emits a hit once a later source
 * adds its MBID, so an earlier copy keyed only by local id must be replaced.
 */
function musicAliases(h: MusicSearchHit): string[] {
	const keys = [musicHitKey(h)];
	if (h.localId) keys.push(`${h.kind}:local:${h.localId}`);
	if (h.mbid) keys.push(`${h.kind}:mb:${h.mbid}`);
	return keys;
}

function movieKey(h: MovieSearchHit): string {
	if (h.imdbId) return `imdb:${h.imdbId}`;
	if (h.tmdbId) return `tmdb:${h.tmdbId}`;
	if (h.movieId) return `local:${h.movieId}`;
	return `slug:${h.title.toLowerCase().replace(/\s+/g, '-')}|${h.year ?? ''}`;
}
/** Every key a movie hit is known by (the server merges hits sharing any). */
function movieAliases(h: MovieSearchHit): string[] {
	const keys: string[] = [];
	if (h.imdbId) keys.push(`imdb:${h.imdbId}`);
	if (h.tmdbId) keys.push(`tmdb:${h.tmdbId}`);
	if (h.movieId) keys.push(`local:${h.movieId}`);
	keys.push(movieKey(h));
	return keys;
}
function personKey(h: PersonSearchHit): string {
	if (h.tmdbId) return `tmdb:${h.tmdbId}`;
	if (h.traktId) return `trakt:${h.traktId}`;
	return `key:${h.personKey}`;
}

function tierFor(query: string, isOwned: boolean, label: string): number {
	const q = query.toLowerCase();
	const t = label.toLowerCase();
	if (t === q) return isOwned ? 0 : 1;
	if (t.startsWith(q)) return isOwned ? 2 : 3;
	return isOwned ? 4 : 5;
}

export interface UseSearchStreamResult<T extends SearchStreamType> {
	results: Hit<T>[];
	isLoading: boolean;
	sources: SearchSource[];
	error?: string;
	/** A later page may add results (movie / person streams; TMDB paging). */
	hasMore: boolean;
	/** Highest page loaded so far (1-based). */
	page: number;
	/** Fetch the next page; results append after what is already shown. */
	loadMore: () => void;
}

const labelOf = (h: unknown): string =>
	((h as { title?: string; name?: string }).title ??
		(h as { name?: string }).name ??
		'') as string;

/**
 * Streams federated search results via SSE. Opens an EventSource for
 * the query, merges results by canonical dedup key as events arrive,
 * and sorts by (page, tier, matchScore) on each batch — later pages
 * append below earlier ones so the list never jumps while scrolling.
 * Auto-closes when the server emits `done`, on unmount, or on query change.
 */
export function useSearchStream<T extends SearchStreamType>(
	type: T,
	query: string,
): UseSearchStreamResult<T> {
	const [results, setResults] = useState<Hit<T>[]>([]);
	const [isLoading, setLoading] = useState(false);
	const [sources, setSources] = useState<SearchSource[]>([]);
	const [error, setError] = useState<string | undefined>(undefined);
	const [hasMore, setHasMore] = useState(false);
	const [page, setPage] = useState(1);
	const esRef = useRef<EventSource | null>(null);
	/** Current hits by key, plus the page each hit first arrived on. */
	const byKeyRef = useRef(new Map<string, Hit<T>>());
	const pageOfRef = useRef(new Map<string, number>());

	const keyOf = (h: Hit<T>) =>
		type === 'movie'
			? movieKey(h as MovieSearchHit)
			: type === 'person'
				? personKey(h as PersonSearchHit)
				: musicHitKey(h as MusicSearchHit);
	const aliasesOf = (h: Hit<T>): string[] =>
		type === 'music'
			? musicAliases(h as MusicSearchHit)
			: type === 'movie'
				? movieAliases(h as MovieSearchHit)
				: [keyOf(h)];

	const open = (q: string, pageNo: number) => {
		esRef.current?.close();
		setLoading(true);
		setPage(pageNo);
		// EventSource can't set Authorization headers, so the JWT
		// rides along as a query-string token (same pattern HLS.js
		// and subtitle endpoints use). The server's auth guard checks
		// for ?token= before falling back to cookies.
		const token = localStorage.getItem('mu_token');
		const tokenParam = token ? `&token=${encodeURIComponent(token)}` : '';
		const pageParam = pageNo > 1 ? `&page=${pageNo}` : '';
		const es = new EventSource(
			`/api/v1/search/${STREAM_PATH[type]}/stream?q=${encodeURIComponent(q)}${pageParam}${tokenParam}`,
		);
		esRef.current = es;

		es.onmessage = (msg) => {
			let ev: SearchEvent<Hit<T>>;
			try {
				ev = JSON.parse(msg.data) as SearchEvent<Hit<T>>;
			} catch {
				return;
			}
			if (ev.kind === 'results') {
				setSources((prev) => (prev.includes(ev.source) ? prev : [...prev, ev.source]));
				const byKey = byKeyRef.current;
				const pageOf = pageOfRef.current;
				for (const h of ev.items) {
					// Drop earlier copies known under another alias (local id → MBID,
					// IMDb-only → merged with TMDB); keep the earliest page.
					const aliases = new Set(aliasesOf(h));
					let firstPage = pageNo;
					for (const [k, old] of byKey) {
						if (aliasesOf(old).some((a) => aliases.has(a))) {
							firstPage = Math.min(firstPage, pageOf.get(k) ?? pageNo);
							byKey.delete(k);
							pageOf.delete(k);
						}
					}
					const key = keyOf(h);
					byKey.set(key, h);
					pageOf.set(key, firstPage);
				}
				const all = Array.from(byKey.entries());
				all.sort(([ka, a], [kb, b]) => {
					const pa = pageOf.get(ka) ?? 1;
					const pb = pageOf.get(kb) ?? 1;
					if (pa !== pb) return pa - pb;
					const tA = tierFor(q, a.isOwned, labelOf(a));
					const tB = tierFor(q, b.isOwned, labelOf(b));
					if (tA !== tB) return tA - tB;
					return (b.matchScore ?? 0) - (a.matchScore ?? 0);
				});
				setResults(all.map(([, h]) => h));
			} else if (ev.kind === 'error') {
				setError(`${ev.source}: ${ev.message}`);
			} else if (ev.kind === 'done') {
				setHasMore(!!ev.hasMore);
				setLoading(false);
				es.close();
			}
		};
		es.onerror = () => {
			setError('Search stream interrupted');
			setLoading(false);
			setHasMore(false);
			es.close();
		};
	};

	useEffect(() => {
		esRef.current?.close();
		byKeyRef.current = new Map();
		pageOfRef.current = new Map();
		setResults([]);
		setSources([]);
		setError(undefined);
		setHasMore(false);
		setPage(1);

		if (!query || query.trim().length < 2) {
			setLoading(false);
			return;
		}
		open(query, 1);
		return () => esRef.current?.close();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [type, query]);

	const loadMore = () => {
		if (isLoading || !hasMore || !query || query.trim().length < 2) return;
		setHasMore(false);
		open(query, page + 1);
	};

	return { results, isLoading, sources, error, hasMore, page, loadMore };
}
