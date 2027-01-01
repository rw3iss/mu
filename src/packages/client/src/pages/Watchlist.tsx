import { useEffect, useState } from 'preact/hooks';
import { ZoomArea, ZoomControl } from '@/components/common/ZoomControl';
import { MovieGrid } from '@/components/movie/MovieGrid';
import { useUiSetting } from '@/hooks/useUiSetting';
import { useZoom } from '@/hooks/useZoom';
import { api } from '@/services/api';
import { moviesService } from '@/services/movies.service';
import type { Movie } from '@/state/library.state';
import { watchlistIds } from '@/state/watchlist.state';
import styles from './Watchlist.module.scss';

type SortDir = 'desc' | 'asc';

interface WatchlistProps {
	path?: string;
}

export function Watchlist(_props: WatchlistProps) {
	const [movies, setMovies] = useState<Movie[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [viewingUnwatched, setViewingUnwatched] = useState(false);
	// Sort direction by date-added, persisted across sessions. Default 'desc'
	// (newest first) matches the previous behavior.
	const [sortDir, setSortDir] = useUiSetting<SortDir>('watchlist.sortDir', 'desc');
	const zoom = useZoom('watchlist');

	useEffect(() => {
		if (viewingUnwatched) return;
		async function load() {
			setIsLoading(true);
			try {
				const data =
					await api.get<
						Array<
							{
								id: string;
								movieId: string;
								addedAt: string;
								notes: string | null;
								movieTitle: string;
								movieYear: number;
								moviePosterUrl: string;
								movieThumbnailUrl: string;
								movieOverview: string;
								movieRuntimeMinutes: number;
								imdbRating: number | null;
								imdbVotes: number | null;
								tmdbRating: number | null;
								tmdbVotes: number | null;
								rtRating: number | null;
								metacriticRating: number | null;
								userRating: number | null;
							} & Pick<Movie, 'muRating' | 'muRatingCount'>
						>
					>('/watchlist');
				// Map watchlist entries to Movie shape for MovieGrid
				setMovies(
					data.map((entry) => ({
						id: entry.movieId,
						title: entry.movieTitle ?? 'Untitled',
						year: entry.movieYear ?? 0,
						overview: entry.movieOverview ?? '',
						posterUrl: entry.moviePosterUrl || entry.movieThumbnailUrl || '',
						backdropUrl: '',
						runtime: entry.movieRuntimeMinutes ?? 0,
						genres: [],
						cast: [],
						rating: entry.userRating ?? 0,
						// Card score chips (filtered by the user's rating toggles).
						imdbRating: entry.imdbRating ?? undefined,
						imdbVotes: entry.imdbVotes ?? undefined,
						tmdbRating: entry.tmdbRating ?? undefined,
						tmdbVotes: entry.tmdbVotes ?? undefined,
						rtRating: entry.rtRating ?? undefined,
						metacriticRating: entry.metacriticRating ?? undefined,
						muRating: entry.muRating,
						muRatingCount: entry.muRatingCount ?? 0,
						addedAt: entry.addedAt ?? '',
						inWatchlist: true,
					})),
				);
			} catch (error) {
				console.error('Failed to load watchlist:', error);
			} finally {
				setIsLoading(false);
			}
		}

		load();
	}, [viewingUnwatched]);

	useEffect(() => {
		if (!viewingUnwatched) return;
		setIsLoading(true);
		moviesService
			.list({ hideWatched: 'true', pageSize: '200', sortBy: 'addedAt', sortOrder: 'desc' })
			.then((response) => {
				setMovies(response.movies);
			})
			.catch((error) => {
				console.error('Failed to load unwatched movies:', error);
			})
			.finally(() => {
				setIsLoading(false);
			});
	}, [viewingUnwatched]);

	// Keep the rendered list in sync with the shared `watchlistIds` signal:
	// when the user removes a movie via MovieOptionsMenu, the signal updates
	// and we reactively drop the row from the displayed list — no refresh
	// needed. Accessing `.value` here subscribes the component to changes.
	const live = watchlistIds.value;
	const visibleMovies =
		viewingUnwatched || live === null ? movies : movies.filter((m) => live.has(m.id));

	// Sort by date-added in the persisted direction (ISO strings compare
	// lexicographically). Copy first so we never mutate the source array.
	const sortedMovies = [...visibleMovies].sort((a, b) => {
		const cmp = (a.addedAt ?? '').localeCompare(b.addedAt ?? '');
		return sortDir === 'asc' ? cmp : -cmp;
	});

	return (
		<div class={styles.watchlist}>
			<div class={styles.header}>
				<h1 class={styles.title}>{viewingUnwatched ? 'Unwatched Movies' : 'Watchlist'}</h1>
				<span class={styles.count}>
					{visibleMovies.length} {visibleMovies.length === 1 ? 'movie' : 'movies'}
				</span>
				<button
					onClick={() => setViewingUnwatched(!viewingUnwatched)}
					style={{
						padding: '4px 12px',
						borderRadius: 'var(--radius-md)',
						border: '1px solid var(--color-border)',
						background: viewingUnwatched
							? 'var(--color-accent)'
							: 'var(--color-bg-elevated)',
						color: viewingUnwatched ? '#fff' : 'var(--color-text-secondary)',
						cursor: 'pointer',
						fontSize: 'var(--font-size-sm)',
						marginLeft: 'var(--space-md)',
					}}
				>
					{viewingUnwatched ? 'View Watchlist' : 'View Unwatched'}
				</button>
				<button
					onClick={() => setSortDir(sortDir === 'desc' ? 'asc' : 'desc')}
					title="Toggle sort direction by date added"
					style={{
						padding: '4px 12px',
						borderRadius: 'var(--radius-md)',
						border: '1px solid var(--color-border)',
						background: 'var(--color-bg-elevated)',
						color: 'var(--color-text-secondary)',
						cursor: 'pointer',
						fontSize: 'var(--font-size-sm)',
						marginLeft: 'var(--space-sm)',
					}}
				>
					{sortDir === 'desc' ? 'Newest first ↓' : 'Oldest first ↑'}
				</button>
				<ZoomControl zoom={zoom} class={styles.zoom} />
			</div>

			<ZoomArea zoom={zoom}>
				<MovieGrid
					movies={sortedMovies}
					isLoading={isLoading}
					emptyMessage={
						viewingUnwatched
							? 'All movies have been watched! Nice.'
							: 'Your watchlist is empty. Browse the library and add movies you want to watch.'
					}
				/>
			</ZoomArea>
		</div>
	);
}
