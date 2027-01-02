import type { MovieSearchHit, PersonSearchHit } from '@mu/shared';
import { EMPTY_MOVIE_SEARCH_DEFAULTS } from '@mu/shared';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Button } from '@/components/common/Button';
import { Icon } from '@/components/common/Icon';
import { ResultFilterBar } from '@/components/common/ResultFilterBar';
import { Spinner } from '@/components/common/Spinner';
import { ZoomArea, ZoomControl } from '@/components/common/ZoomControl';
import { DiscoverFilters as FilterPanel } from '@/components/discover/DiscoverFilters';
import { DiscoverResultCard } from '@/components/discover/DiscoverResultCard';
import { IncludeToggle } from '@/components/discover/IncludeToggle';
import { QuickStartPanel } from '@/components/discover/QuickStartPanel';
import { SeedChip } from '@/components/discover/SeedChip';
import { SeedSearch } from '@/components/discover/SeedSearch';
import { useMovieSearchDefaults } from '@/hooks/useMovieSearchDefaults';
import { useSeo } from '@/hooks/useSeo';
import { useUiSetting } from '@/hooks/useUiSetting';
import { useZoom } from '@/hooks/useZoom';
import { moviesService } from '@/services/movies.service';
import { wsService } from '@/services/websocket.service';
import {
	addPersonSeed,
	addSeed,
	clearFilters,
	clearSeeds,
	enrichmentsQueued,
	errorMessage,
	filters,
	includeMode,
	isLoading,
	personSeedKeys,
	personSeedLabels,
	removePersonSeed,
	removeSeed,
	restoreDiscoverScroll,
	results,
	runDiscover,
	saveDiscoverScroll,
	scheduleDiscover,
	seedLabels,
	seedMovieIds,
	setFilters,
	setIncludeMode,
	setSeed,
	setUseProfile,
	unresolvedPersonKeys,
	useProfile,
} from '@/state/discover.state';
import { movieSearchDefaults } from '@/state/movie-search-defaults.state';
import { notifyError } from '@/state/notifications.state';
import { watchPositions } from '@/state/watchPositions.state';
import {
	defaultsToFilters,
	EMPTY_FILTERS,
	filterAndSortResults,
	type ResultFilterState,
} from '@/utils/result-filters';
import styles from './Discover.module.scss';

interface DiscoverProps {
	path?: string;
}

/**
 * Discover / Recommendations page. Three modes:
 *   - No seed → personalised, based on the user's taste profile.
 *   - One seed movie → "similar to X" with optional filters.
 *   - Multiple seeds → multi-input (variance-aware centroid vs
 *     union-of-neighbours), used by collection / group flows.
 *
 * Seed + filter state lives in `discover.state`. URL query params
 * (`?seedMovieId=`, `?seedMovieIds=`) populate state on first mount.
 */
export function Discover(_props: DiscoverProps) {
	const zoom = useZoom('discover');
	useSeo({
		title: 'Discover',
		description:
			'Find your next movie — recommendations based on your taste, seeds, and filters.',
		type: 'website',
	});
	const [genres, setGenres] = useState<string[]>([]);
	const [showFilters, setShowFilters] = useUiSetting('discover_filters_open', true);

	// On mount: parse URL params, load genres.
	useEffect(() => {
		const url = new URL(window.location.href);
		const seedId = url.searchParams.get('seedMovieId');
		const seedIds = url.searchParams.get('seedMovieIds');
		const seedLabel = url.searchParams.get('seedLabel');

		if (seedId) {
			setSeed(seedId, seedLabel ?? undefined);
		} else if (seedIds) {
			const ids = seedIds.split(',').filter(Boolean);
			if (ids.length > 0) {
				seedMovieIds.value = ids;
			}
		}

		moviesService
			.getGenres()
			.then(setGenres)
			.catch(() => setGenres([]));
		// Re-fetch then restore scroll once results have rendered. We
		// look at the in-memory results length too — if the user is
		// returning from a movie detail with state already populated,
		// no network call is needed before restoring.
		const restore = restoreDiscoverScroll();
		runDiscover().then(() => {
			if (restore != null) {
				requestAnimationFrame(() => {
					requestAnimationFrame(() => window.scrollTo(0, restore));
				});
			}
		});

		// Save scroll position on unmount so the next /discover mount
		// can put us back where we were.
		return () => {
			saveDiscoverScroll();
		};
	}, []);

	// Re-fetch whenever seeds, person seeds, filters, include mode, or
	// the use-profile flag change. Debounced (~220ms) so typing in
	// the cast/director field doesn't fire a request per keystroke.
	useEffect(() => {
		const dispose = seedMovieIds.subscribe(() => scheduleDiscover());
		const dispose2 = filters.subscribe(() => scheduleDiscover());
		const dispose3 = includeMode.subscribe(() => scheduleDiscover());
		const dispose4 = personSeedKeys.subscribe(() => scheduleDiscover());
		const dispose5 = useProfile.subscribe(() => scheduleDiscover());
		return () => {
			dispose();
			dispose2();
			dispose3();
			dispose4();
			dispose5();
		};
	}, []);

	// Auto-refresh when background external-enrichment jobs finish so
	// freshly-hydrated stubs (ratings, posters, overview) replace the
	// "Enriching…" placeholders without the user clicking Refresh.
	//
	// This used to call scheduleDiscover() on EVERY finished job, which is a
	// feedback loop: a `notOwned` discover harvests external candidates and
	// queues more enrichment jobs, each of which triggered another discover,
	// which queued more again. It ran at ~40 requests/minute, and because each
	// new request aborts the previous one client-side (while the server keeps
	// executing the abandoned work), it saturated the backend and stalled
	// playback.
	//
	// Now: coalesce a whole burst of completions into ONE refresh on a long
	// settle timer, and cap how many times a single search may auto-refresh.
	// The banner still tells the user they can refresh manually.
	useEffect(() => {
		let settleTimer: ReturnType<typeof setTimeout> | null = null;
		let refreshes = 0;
		const MAX_AUTO_REFRESHES = 2;
		const SETTLE_MS = 6000;

		const handle = (data: unknown) => {
			const ev = data as { type?: string };
			if (ev?.type !== 'external-enrichment') return;
			if (enrichmentsQueued.value <= 0) return;
			if (refreshes >= MAX_AUTO_REFRESHES) return;
			if (settleTimer) clearTimeout(settleTimer);
			settleTimer = setTimeout(() => {
				settleTimer = null;
				refreshes += 1;
				scheduleDiscover();
			}, SETTLE_MS);
		};
		// A user-initiated search resets the budget.
		const disposeReset = seedMovieIds.subscribe(() => {
			refreshes = 0;
		});
		const disposeReset2 = personSeedKeys.subscribe(() => {
			refreshes = 0;
		});

		wsService.on('job:completed', handle);
		wsService.on('job:failed', handle);
		return () => {
			if (settleTimer) clearTimeout(settleTimer);
			disposeReset();
			disposeReset2();
			wsService.off('job:completed', handle);
			wsService.off('job:failed', handle);
		};
	}, []);

	const rawList = results.value;
	const loading = isLoading.value;
	const err = errorMessage.value;
	const seeds = seedMovieIds.value;
	const seedLabelMap = seedLabels.value;
	const filterValue = filters.value;

	// Client-side watch-state filter. The watch positions live in a
	// signal already (hydrated on app init + kept fresh during
	// playback), so this is a free local pass without a server
	// round-trip. "All" / unset → bypass.
	const watched = filterValue.watched ?? 'all';
	const positions = watchPositions.value;
	const list =
		watched === 'all'
			? rawList
			: rawList.filter((m) => {
					const pos = positions[m.movieId];
					if (watched === 'unwatched') return !pos || pos.positionSeconds <= 0;
					if (watched === 'in-progress') return !!pos && pos.positionSeconds > 0;
					if (watched === 'watched') return !!pos && pos.positionSeconds > 0;
					return true;
				});

	// Client-side sort over whatever the server returned. Discover's Refine
	// sidebar owns the *server* filters (they change what gets fetched); this
	// bar only reorders what came back, so the two never fight.
	const [sortState, setSortState] = useState<ResultFilterState>(EMPTY_FILTERS);
	const { save: saveDefaults } = useMovieSearchDefaults({
		apply: (d) => setSortState((prev) => ({ ...prev, sort: defaultsToFilters(d).sort })),
	});
	const sortedList = useMemo(
		() =>
			filterAndSortResults(list, sortState, (m) => ({
				title: m.title,
				year: m.year,
				rating: m.rating ?? null,
				votes: m.votes ?? null,
				inLibrary: m.inLibrary ?? m.source === 'library',
			})),
		[list, sortState],
	);

	const headerTitle =
		seeds.length === 0
			? 'For you'
			: seeds.length === 1
				? `Similar to ${seedLabelMap[seeds[0]!] ?? 'your selection'}`
				: `Similar to your ${seeds.length} selections`;

	const headerSubtitle =
		seeds.length === 0
			? 'Recommendations from your taste profile — rated and watched movies.'
			: 'Based on shared cast, genres, plot, and external recommendation data.';

	return (
		<div class={styles.page}>
			<header class={styles.header}>
				<div>
					<h1 class={styles.title}>{headerTitle}</h1>
					<p class={styles.subtitle}>{headerSubtitle}</p>
				</div>
				<div class={styles.headerActions}>
					<button
						type="button"
						class={styles.refreshBtn}
						onClick={() => runDiscover()}
						disabled={loading}
						aria-label="Refresh recommendations"
						title="Refresh with current filters"
					>
						<svg
							class={loading ? styles.refreshSpinning : undefined}
							width={14}
							height={14}
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width={2.25}
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="M21 12a9 9 0 1 1-3-6.7" />
							<polyline points="21 4 21 10 15 10" />
						</svg>
						<span>Refresh</span>
					</button>
					<IncludeToggle value={includeMode.value} onChange={setIncludeMode} />
				</div>
			</header>

			{enrichmentsQueued.value > 0 && (
				<div class={styles.enrichBanner}>
					Enriching {enrichmentsQueued.value} new candidate
					{enrichmentsQueued.value === 1 ? '' : 's'} in the background. Refresh in a few
					seconds for sharper rankings.
				</div>
			)}

			<SeedSearch
				movieSeedKeys={seeds}
				personSeedKeys={personSeedKeys.value}
				includeMode={includeMode.value}
				onPickMovie={(m: MovieSearchHit) => {
					// Not-in-library films seed by external key; the server
					// turns `tmdb:` / `imdb:` into a stub row with metadata.
					const id =
						m.movieId ??
						(m.tmdbId ? `tmdb:${m.tmdbId}` : m.imdbId ? `imdb:${m.imdbId}` : null);
					if (id) addSeed(id, m.year ? `${m.title} (${m.year})` : m.title);
					else notifyError(`Can't use “${m.title}” as a seed: no TMDB or IMDb id.`);
				}}
				onPickPerson={(p: PersonSearchHit) => addPersonSeed(p.personKey, p.name)}
			/>

			{(seeds.length > 0 || personSeedKeys.value.length > 0) && (
				<div class={styles.seedRow}>
					{seeds.map((id) => (
						<SeedChip
							key={id}
							kind="movie"
							label={seedLabelMap[id] ?? id.slice(0, 8)}
							href={`/movie/${id}`}
							onRemove={() => removeSeed(id)}
						/>
					))}
					{personSeedKeys.value.map((key) => (
						<SeedChip
							key={key}
							kind="person"
							label={personSeedLabels.value[key] ?? key}
							href={/^(tmdb|name):/.test(key) ? `/person/${key}` : undefined}
							onRemove={() => removePersonSeed(key)}
						/>
					))}
					{(seeds.length > 0 || personSeedKeys.value.length > 0) && (
						<button class={styles.clearLink} onClick={clearSeeds}>
							Clear seed{seeds.length + personSeedKeys.value.length > 1 ? 's' : ''}
						</button>
					)}
				</div>
			)}

			{unresolvedPersonKeys.value.length > 0 && (
				<div class={styles.enrichBanner}>
					Couldn't find library credits for{' '}
					{unresolvedPersonKeys.value
						.map((k) => personSeedLabels.value[k] ?? k)
						.join(', ')}
					. No film credits were found for them, so they are not used as seeds.
				</div>
			)}

			<button
				type="button"
				class={styles.filtersToggle}
				onClick={() => setShowFilters(!showFilters)}
				aria-expanded={showFilters}
				aria-controls="discover-filters"
			>
				<Icon name={showFilters ? 'chevron-left' : 'chevron-right'} size={14} />
				{showFilters ? 'Hide Filters' : 'Show Filters'}
			</button>

			<div class={`${styles.layout} ${showFilters ? '' : styles.layoutCollapsed}`}>
				<aside
					id="discover-filters"
					class={styles.sidebar}
					aria-hidden={!showFilters}
					inert={!showFilters}
				>
					<div class={styles.sidebarInner}>
						<button
							type="button"
							class={`${styles.profileToggle} ${useProfile.value ? styles.profileToggleActive : ''}`}
							onClick={() => setUseProfile(!useProfile.value)}
							aria-pressed={useProfile.value}
							title={
								useProfile.value
									? 'Recommendations include your favorites, ratings, and watch history'
									: 'Recommendations ignore your profile — filters and seeds only'
							}
						>
							<span class={styles.profileToggleDot} aria-hidden="true" />
							<span class={styles.profileToggleLabel}>
								Use My Profile{useProfile.value ? '' : ' (off)'}
							</span>
						</button>
						<QuickStartPanel disabled={!useProfile.value} />
						<FilterPanel
							value={filterValue}
							availableGenres={genres}
							onChange={setFilters}
							onClear={clearFilters}
						/>
					</div>
				</aside>

				<main class={styles.main}>
					{loading && list.length === 0 ? (
						<div class={styles.loading}>
							<Spinner size="lg" />
						</div>
					) : err ? (
						<div class={styles.error}>
							<p>{err}</p>
							<Button onClick={() => runDiscover()}>Retry</Button>
						</div>
					) : list.length === 0 ? (
						<div class={styles.empty}>
							<p>No recommendations yet.</p>
							<p class={styles.emptyHint}>
								{seeds.length === 0 && personSeedKeys.value.length === 0 ? (
									useProfile.value ? (
										<>
											Add a few favorites — star a movie or person — and
											they'll seed your recommendations. You can also pick a
											movie or actor in the search fields above.
										</>
									) : (
										<>
											No results. Enable <strong>Use My Profile</strong>{' '}
											above, or add a movie or actor in the search fields to
											find new movies.
										</>
									)
								) : (
									'Try loosening your filters, or pick a different seed.'
								)}
							</p>
						</div>
					) : (
						<>
							<div class={styles.resultsToolbar}>
								<ResultFilterBar
									value={sortState}
									onChange={setSortState}
									count={sortedList.length}
									// Refine already owns year/rating/votes (server-side) and
									// the Include toggle owns library state — showing them
									// again here would be two controls for one concept.
									hide={['library', 'minYear', 'minRating', 'minVotes']}
									onSaveDefaults={async () => {
										// Only this bar's control is editable here, so merge
										// rather than replace — a blanket save would wipe the
										// filters saved from Known For / Similar.
										const base =
											movieSearchDefaults.value ??
											EMPTY_MOVIE_SEARCH_DEFAULTS;
										await saveDefaults({ ...base, sort: sortState.sort });
									}}
								/>
								<ZoomControl zoom={zoom} />
							</div>
							<ZoomArea zoom={zoom}>
								<div
									class={`${styles.grid} ${loading ? styles.gridLoading : ''}`}
									aria-busy={loading || undefined}
								>
									{sortedList.map((movie) => (
										<DiscoverResultCard key={movie.movieId} movie={movie} />
									))}
								</div>
							</ZoomArea>
						</>
					)}
				</main>
			</div>
		</div>
	);
}
