import type { MovieSearchHit, PersonSearchHit } from '@mu/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useSearchStream, viewSearchHit } from '@/components/common/EntitySearchInput';
import { Icon } from '@/components/common/Icon';
import { SegmentedControl } from '@/components/common/SegmentedControl';
import { Select } from '@/components/common/Select';
import { usePopover } from '@/hooks/usePopover';
import { useUiSetting } from '@/hooks/useUiSetting';
import type { IncludeMode } from '@/services/discover.service';
import styles from './SeedSearch.module.scss';

type Tab = 'all' | 'movie' | 'person';
type LibFilter = 'any' | 'owned' | 'notOwned';
type SortKey = 'match' | 'rating' | 'year' | 'name';

/** Rows revealed per step; matches the server's TMDB page size. */
const PAGE = 20;
/** Rows per group in the "All" view. */
const GROUP_PREVIEW = 5;

type Row =
	| { kind: 'movie'; key: string; hit: MovieSearchHit }
	| { kind: 'person'; key: string; hit: PersonSearchHit };

export interface SeedSearchProps {
	/** Keys already used as seeds (movie ids / `tmdb:` / `imdb:`; person keys). */
	movieSeedKeys: string[];
	personSeedKeys: string[];
	/** Discover's include mode; the panel's library filter starts from it. */
	includeMode: IncludeMode;
	onPickMovie: (hit: MovieSearchHit) => void;
	onPickPerson: (hit: PersonSearchHit) => void;
}

/** All keys a movie hit can be stored under as a seed. */
function movieKeys(h: MovieSearchHit): string[] {
	const keys: string[] = [];
	if (h.movieId) keys.push(h.movieId);
	if (h.tmdbId) keys.push(`tmdb:${h.tmdbId}`);
	if (h.imdbId) keys.push(`imdb:${h.imdbId}`);
	return keys;
}

function movieRowKey(h: MovieSearchHit): string {
	return movieKeys(h)[0] ?? `${h.title}|${h.year ?? ''}`;
}

function libFromInclude(mode: IncludeMode): LibFilter {
	return mode === 'owned' ? 'owned' : mode === 'notOwned' ? 'notOwned' : 'any';
}

function formatVotes(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
	return String(n);
}

const ratingOf = (h: MovieSearchHit) => h.imdbRating ?? h.tmdbRating ?? null;

function sortRows(rows: Row[], sort: SortKey): Row[] {
	if (sort === 'match') return rows; // stream order: page → tier → score
	const out = [...rows];
	const name = (r: Row) => (r.kind === 'movie' ? r.hit.title : r.hit.name);
	out.sort((a, b) => {
		if (sort === 'name') return name(a).localeCompare(name(b));
		if (a.kind === 'movie' && b.kind === 'movie') {
			const d =
				sort === 'rating'
					? (ratingOf(b.hit) ?? -1) - (ratingOf(a.hit) ?? -1)
					: (b.hit.year ?? 0) - (a.hit.year ?? 0);
			if (d !== 0) return d;
		}
		return (b.hit.matchScore ?? 0) - (a.hit.matchScore ?? 0);
	});
	return out;
}

const SORT_LABEL: Record<SortKey, string> = {
	match: 'Best match',
	rating: 'Rating',
	year: 'Newest',
	name: 'Name A–Z',
};

/**
 * One search box for Discover seeds. Movies and people are searched at the
 * same time on their own streams; each group fills in as its sources answer.
 * The panel filters by type and by library status, sorts, and pages in 20 rows
 * at a time (revealed while scrolling, then fetched from TMDB page by page).
 */
export function SeedSearch({
	movieSeedKeys,
	personSeedKeys,
	includeMode,
	onPickMovie,
	onPickPerson,
}: SeedSearchProps) {
	const [raw, setRaw] = useState('');
	const [query, setQuery] = useState('');
	const [open, setOpen] = useState(false);
	const [tab, setTab] = useState<Tab>('all');
	const [lib, setLib] = useState<LibFilter>(libFromInclude(includeMode));
	const [sort, setSort] = useUiSetting<SortKey>('discover_seed_sort', 'match');
	const [shown, setShown] = useState(PAGE);
	const [activeIdx, setActiveIdx] = useState(-1);
	const wrapRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const bodyRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const t = setTimeout(() => setQuery(raw.trim()), 250);
		return () => clearTimeout(t);
	}, [raw]);

	// The page's include mode is the default library filter.
	useEffect(() => setLib(libFromInclude(includeMode)), [includeMode]);

	const movies = useSearchStream('movie', query);
	const people = useSearchStream('person', query);

	const close = useCallback(() => setOpen(false), []);
	usePopover({ ref: wrapRef, open, onClose: close });

	// New query / filter / tab → back to the first page and the top.
	useEffect(() => {
		setShown(PAGE);
		setActiveIdx(-1);
		bodyRef.current?.scrollTo({ top: 0 });
	}, [query, tab, lib, sort]);

	const movieSeedSet = useMemo(() => new Set(movieSeedKeys), [movieSeedKeys]);
	const personSeedSet = useMemo(() => new Set(personSeedKeys), [personSeedKeys]);

	const passesLib = (owned: boolean) => (lib === 'any' ? true : lib === 'owned' ? owned : !owned);

	const movieRows = useMemo<Row[]>(
		() =>
			sortRows(
				movies.results
					.filter((h) => passesLib(h.isOwned))
					.map((hit) => ({ kind: 'movie' as const, key: movieRowKey(hit), hit })),
				sort,
			),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[movies.results, lib, sort],
	);
	const personRows = useMemo<Row[]>(
		() =>
			sortRows(
				people.results
					.filter((h) => passesLib(h.isOwned))
					.map((hit) => ({ kind: 'person' as const, key: hit.personKey, hit })),
				sort,
			),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[people.results, lib, sort],
	);

	// Library titles all arrive on page 1, so extra pages only help otherwise.
	const canPage = lib !== 'owned';
	const activeStream = tab === 'movie' ? movies : tab === 'person' ? people : null;
	const tabRows = tab === 'movie' ? movieRows : tab === 'person' ? personRows : [];

	/** Rows in display order (drives keyboard navigation). */
	const flat: Row[] =
		tab === 'all'
			? [...movieRows.slice(0, GROUP_PREVIEW), ...personRows.slice(0, GROUP_PREVIEW)]
			: tabRows.slice(0, shown);

	const isAdded = (r: Row) =>
		r.kind === 'movie'
			? movieKeys(r.hit).some((k) => movieSeedSet.has(k))
			: personSeedSet.has(r.hit.personKey);

	const pick = (r: Row) => {
		if (isAdded(r)) return;
		if (r.kind === 'movie') onPickMovie(r.hit);
		else onPickPerson(r.hit);
		inputRef.current?.focus();
	};

	const view = (r: Row) => {
		setOpen(false);
		viewSearchHit(r.hit);
	};

	const showMore = () => {
		if (!activeStream) return;
		if (shown < tabRows.length) setShown((n) => n + PAGE);
		else if (canPage && activeStream.hasMore && !activeStream.isLoading) {
			activeStream.loadMore();
			setShown((n) => n + PAGE);
		}
	};

	const onScroll = () => {
		const el = bodyRef.current;
		if (!el || tab === 'all') return;
		if (el.scrollTop + el.clientHeight >= el.scrollHeight - 120) showMore();
	};

	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'Escape') {
			setOpen(false);
			return;
		}
		if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) setOpen(true);
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			setActiveIdx((i) => Math.min(i + 1, flat.length - 1));
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			setActiveIdx((i) => Math.max(i - 1, 0));
		} else if (e.key === 'Enter' && activeIdx >= 0 && flat[activeIdx]) {
			e.preventDefault();
			if (e.shiftKey) view(flat[activeIdx]!);
			else pick(flat[activeIdx]!);
		}
	};

	// Keep the keyboard row in view.
	useEffect(() => {
		if (activeIdx < 0) return;
		bodyRef.current
			?.querySelector(`[data-idx="${activeIdx}"]`)
			?.scrollIntoView({ block: 'nearest' });
	}, [activeIdx]);

	const searching = movies.isLoading || people.isLoading;
	const panelOpen = open && query.length >= 2;

	const renderRow = (r: Row, idx: number) => {
		const added = isAdded(r);
		const active = idx === activeIdx;
		const owned = r.hit.isOwned;
		let title: string;
		let meta: string;
		let img: string | undefined;
		if (r.kind === 'movie') {
			const h = r.hit;
			title = h.title;
			const rating = ratingOf(h);
			const votes = h.imdbRating != null ? h.imdbVotes : h.tmdbVotes;
			meta = [
				rating != null
					? `★ ${rating.toFixed(1)}${votes ? ` · ${formatVotes(votes)} votes` : ''}`
					: null,
			]
				.filter(Boolean)
				.join(' · ');
			img = h.posterUrl;
		} else {
			const h = r.hit;
			title = h.name;
			meta = [h.role, h.knownFor?.slice(0, 3).join(', ')].filter(Boolean).join(' · ');
			img = h.profileUrl;
		}
		const initials = title
			.split(/\s+/)
			.slice(0, 2)
			.map((w) => w[0] ?? '')
			.join('')
			.toUpperCase();
		return (
			<div
				key={`${r.kind}:${r.key}`}
				data-idx={idx}
				class={`${styles.row} ${active ? styles.rowActive : ''} ${added ? styles.rowAdded : ''}`}
				role="option"
				aria-selected={active}
				aria-disabled={added}
				onMouseMove={() => activeIdx !== idx && setActiveIdx(idx)}
				onClick={() => pick(r)}
				title={`Sources: ${r.hit.sources.join(', ')}`}
			>
				{img ? (
					<img
						class={r.kind === 'movie' ? styles.poster : styles.avatar}
						src={img}
						alt=""
						loading="lazy"
					/>
				) : (
					<span
						class={`${r.kind === 'movie' ? styles.poster : styles.avatar} ${styles.thumbEmpty}`}
						aria-hidden="true"
					>
						{r.kind === 'movie' ? <Icon name="film" size={14} /> : initials}
					</span>
				)}
				<span class={styles.text}>
					<span class={styles.titleLine}>
						<span class={styles.title}>{title}</span>
						{r.kind === 'movie' && r.hit.year && (
							<span class={styles.year}>{r.hit.year}</span>
						)}
					</span>
					{meta && <span class={styles.meta}>{meta}</span>}
				</span>
				<span class={styles.trail}>
					{owned ? (
						<span class={`${styles.mark} ${styles.markOwned}`}>In library</span>
					) : r.kind === 'movie' ? (
						<span class={`${styles.mark} ${styles.markExternal}`}>Not in library</span>
					) : null}
					{added ? (
						<span class={styles.added}>
							<Icon name="check" size={12} /> Added
						</span>
					) : (
						<span class={styles.addHint} aria-hidden="true">
							<Icon name="plus" size={12} /> Add
						</span>
					)}
					<button
						type="button"
						class={styles.viewBtn}
						onClick={(e) => {
							e.stopPropagation();
							view(r);
						}}
						title="Open details page (Shift+Enter)"
					>
						View
					</button>
				</span>
			</div>
		);
	};

	const groupStatus = (stream: { isLoading: boolean }, count: number, noun: string) => {
		if (stream.isLoading && count === 0) return <span class={styles.status}>Searching…</span>;
		if (stream.isLoading) return <span class={styles.status}>Searching more sources…</span>;
		if (count === 0)
			return (
				<span class={styles.status}>
					No {noun}
					{lib !== 'any' ? ' for this filter' : ''}
				</span>
			);
		return null;
	};

	const renderGroup = (kind: 'movie' | 'person', rows: Row[], offset: number) => {
		const stream = kind === 'movie' ? movies : people;
		const noun = kind === 'movie' ? 'movies' : 'people';
		const more = rows.length > GROUP_PREVIEW || (canPage && stream.hasMore);
		return (
			<section class={styles.group} aria-label={kind === 'movie' ? 'Movies' : 'People'}>
				<header class={styles.groupHead}>
					<span class={styles.groupTitle}>{kind === 'movie' ? 'Movies' : 'People'}</span>
					<span class={styles.count}>
						{rows.length}
						{canPage && stream.hasMore ? '+' : ''}
					</span>
					{groupStatus(stream, rows.length, noun)}
					{more && (
						<button type="button" class={styles.seeAll} onClick={() => setTab(kind)}>
							See all <Icon name="chevron-right" size={12} />
						</button>
					)}
				</header>
				{rows.slice(0, GROUP_PREVIEW).map((r, i) => renderRow(r, offset + i))}
			</section>
		);
	};

	const renderFooter = () => {
		if (!activeStream) return null;
		const revealedAll = shown >= tabRows.length;
		if (!revealedAll)
			return (
				<button type="button" class={styles.footerBtn} onClick={showMore}>
					Show {Math.min(PAGE, tabRows.length - shown)} more
				</button>
			);
		if (activeStream.isLoading)
			return (
				<div class={styles.footer}>{tabRows.length ? 'Loading more…' : 'Searching…'}</div>
			);
		if (canPage && activeStream.hasMore)
			return (
				<button type="button" class={styles.footerBtn} onClick={showMore}>
					Load more results
				</button>
			);
		return (
			<div class={styles.footer}>
				{tabRows.length === 0
					? `No ${tab === 'movie' ? 'movies' : 'people'}${lib !== 'any' ? ' for this filter' : ''}`
					: 'End of results'}
			</div>
		);
	};

	return (
		<div class={styles.wrap} ref={wrapRef}>
			<div class={`${styles.field} ${panelOpen ? styles.fieldOpen : ''}`}>
				<Icon name="search" size={16} class={styles.fieldIcon} />
				<input
					ref={inputRef}
					class={styles.input}
					role="combobox"
					aria-expanded={panelOpen}
					aria-autocomplete="list"
					placeholder="Add a movie or person…"
					value={raw}
					onInput={(e) => {
						setRaw((e.target as HTMLInputElement).value);
						setOpen(true);
					}}
					onFocus={() => setOpen(true)}
					onKeyDown={onKeyDown as any}
				/>
				{searching && <span class={styles.spinner} aria-hidden="true" />}
				{raw && (
					<button
						type="button"
						class={styles.clearBtn}
						aria-label="Clear search"
						onClick={() => {
							setRaw('');
							setQuery('');
							inputRef.current?.focus();
						}}
					>
						<Icon name="x" size={14} />
					</button>
				)}
			</div>

			{panelOpen && (
				<div class={styles.panel}>
					<div class={styles.toolbar}>
						<SegmentedControl
							size="sm"
							ariaLabel="Result type"
							value={tab}
							onChange={setTab}
							options={[
								{ value: 'all', label: 'All' },
								{
									value: 'movie',
									label: `Movies ${movieRows.length}${canPage && movies.hasMore ? '+' : ''}`,
								},
								{
									value: 'person',
									label: `People ${personRows.length}${canPage && people.hasMore ? '+' : ''}`,
								},
							]}
						/>
						<SegmentedControl
							size="sm"
							ariaLabel="Library filter"
							value={lib}
							onChange={setLib}
							options={[
								{ value: 'any', label: 'Any' },
								{ value: 'owned', label: 'In library' },
								{ value: 'notOwned', label: 'Not in library' },
							]}
						/>
						<div class={styles.sort}>
							<span class={styles.sortLabel}>Sort</span>
							<Select
								size="sm"
								value={sort}
								onChange={setSort}
								menuAlign="end"
								options={(Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({
									value: k,
									label: SORT_LABEL[k],
								}))}
							/>
						</div>
					</div>

					<div class={styles.body} ref={bodyRef} role="listbox" onScroll={onScroll}>
						{tab === 'all' ? (
							<>
								{renderGroup('movie', movieRows, 0)}
								{renderGroup(
									'person',
									personRows,
									Math.min(movieRows.length, GROUP_PREVIEW),
								)}
							</>
						) : (
							<>
								{flat.map((r, i) => renderRow(r, i))}
								{renderFooter()}
							</>
						)}
					</div>

					<div class={styles.hint}>
						<span>
							<kbd>↑</kbd>
							<kbd>↓</kbd> move
						</span>
						<span>
							<kbd>Enter</kbd> add
						</span>
						<span>
							<kbd>Shift</kbd>+<kbd>Enter</kbd> view
						</span>
						<span>
							<kbd>Esc</kbd> close
						</span>
					</div>
				</div>
			)}
		</div>
	);
}
