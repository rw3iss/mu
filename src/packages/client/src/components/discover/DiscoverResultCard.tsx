import { useState } from 'preact/hooks';
import { route } from 'preact-router';
import { MediaCard } from '@/components/common/MediaCard';
import { ProcessingBadge } from '@/components/movie/ProcessingBadge';
import { useWatchPosition } from '@/hooks/useWatchPosition';
import { bookmarksService, type ScoredMovie } from '@/services/discover.service';
import { notifyError, notifySuccess } from '@/state/notifications.state';
import styles from './DiscoverResultCard.module.scss';

interface DiscoverResultCardProps {
	movie: ScoredMovie;
	onSeed?: () => void;
}

/**
 * Discover-page card. Composes `<MediaCard>` and slots in
 * discover-specific affordances: relevance score, IMDB/TMDB
 * rating, "Not in library" pill, hover bar with seed +
 * bookmark, and the top explanation as the caption.
 *
 * Click target lands on `/movie/:id` — library + not-owned
 * movies share the same detail route; that page renders in
 * "preview" mode for non-library items.
 */
export function DiscoverResultCard({ movie, onSeed }: DiscoverResultCardProps) {
	const isOwned = movie.inLibrary ?? movie.source === 'library' ?? true;
	const [bookmarked, setBookmarked] = useState<boolean>(movie.source === 'bookmark');
	const [busy, setBusy] = useState(false);

	const goToDetail = () => {
		route(`/movie/${movie.movieId}`);
	};

	const handleSeed = (e: MouseEvent) => {
		e.stopPropagation();
		if (onSeed) onSeed();
		else route(`/discover?seedMovieId=${encodeURIComponent(movie.movieId)}`);
	};

	const handleBookmark = async (e: MouseEvent) => {
		e.stopPropagation();
		if (busy) return;
		setBusy(true);
		try {
			if (bookmarked) {
				await bookmarksService.remove(movie.movieId);
				setBookmarked(false);
				notifySuccess(`Removed bookmark: ${movie.title}`);
			} else {
				await bookmarksService.add({
					tmdbId: movie.tmdbId ?? null,
					title: movie.title,
					year: movie.year,
				});
				setBookmarked(true);
				notifySuccess(`Bookmarked: ${movie.title}`);
			}
		} catch (err: any) {
			notifyError(err?.message ?? 'Failed');
		} finally {
			setBusy(false);
		}
	};

	const scorePct = Math.round(movie.score * 100);
	const reason = movie.explanation[0];
	// Prefer the movie's full genre list over the server's "Shared genres: a, b"
	// explanation, which is capped at three and reads as jargon on the card.
	const caption =
		movie.genres && movie.genres.length > 0
			? movie.genres.join(', ')
			: (reason ?? '').replace(/^Shared genres:\s*/i, '') || null;
	const fullExplanation = movie.explanation.join('\n• ');
	const tmdb = movie.tmdbRating != null && movie.tmdbRating > 0 ? movie.tmdbRating : null;
	const imdb = movie.imdbRating != null && movie.imdbRating > 0 ? movie.imdbRating : null;
	// Top-right poster badge highlights the *highest* available rating
	// so the card has a single eye-catching number; the subtitle row
	// shows the full breakdown.
	const topRating = tmdb != null || imdb != null ? Math.max(tmdb ?? 0, imdb ?? 0) : null;
	// Prefer the highest available vote count across sources so the
	// label matches whichever source the badge uses.
	const voteCount = Math.max(movie.tmdbVotes ?? 0, movie.imdbVotes ?? 0);
	const votesLabel = voteCount > 0 ? formatVotes(voteCount) : null;
	const runtimeMin = movie.runtimeMinutes ?? 0;
	const runtimeLabel = runtimeMin > 0 ? formatRuntime(runtimeMin) : null;
	const primaryGenre = movie.genres?.[0] ?? null;

	// Resume bar mirrors what library cards show: same hook, same
	// tail-seconds gate, same auto-refresh while the user is mid-play.
	const watch = useWatchPosition(isOwned ? movie.movieId : null);

	const topLeft = (
		<>
			{scorePct > 0 && <span class={styles.scoreBadge}>{scorePct}%</span>}
			{!isOwned && <span class={styles.notOwnedBadge}>Not in library</span>}
			{movie.enriching && <span class={styles.enrichingBadge}>Enriching…</span>}
		</>
	);

	const topRight =
		topRating != null ? (
			<span
				class={styles.ratingBadge}
				title={[
					imdb != null ? `IMDB ${imdb.toFixed(1)}` : null,
					tmdb != null ? `TMDB ${tmdb.toFixed(1)}` : null,
					votesLabel ? `${votesLabel} votes` : null,
				]
					.filter(Boolean)
					.join(' · ')}
			>
				★ {topRating.toFixed(1)}
			</span>
		) : null;

	const hoverOverlay = (
		<>
			<button class={styles.seedBtn} onClick={handleSeed} title="See similar">
				See similar →
			</button>
			{!isOwned && (
				<button
					class={`${styles.bookmarkBtn} ${bookmarked ? styles.bookmarkBtnActive : ''}`}
					onClick={handleBookmark}
					title={bookmarked ? 'Remove bookmark' : 'Bookmark for later'}
					disabled={busy}
				>
					{bookmarked ? '★ Saved' : '☆ Save'}
				</button>
			)}
		</>
	);

	const subtitle = (
		<>
			{/* Row 1: year + certification on the left, the star rating and vote
			    count pushed to the right edge across from them. */}
			<span class={styles.infoRow}>
				<span class={styles.infoLeft}>
					<span>{movie.year ?? '—'}</span>
					{movie.contentRating && (
						<span class={styles.certBadge} title="Content rating">
							{movie.contentRating}
						</span>
					)}
				</span>
				{(topRating != null || votesLabel) && (
					<span class={styles.infoRight}>
						{topRating != null && (
							<span
								class={styles.starRating}
								title={
									imdb != null && tmdb != null
										? `IMDB ${imdb.toFixed(1)} · TMDB ${tmdb.toFixed(1)}`
										: imdb != null
											? `IMDB ${imdb.toFixed(1)}`
											: `TMDB ${tmdb?.toFixed(1)}`
								}
							>
								<span class={styles.star}>★</span>
								{topRating.toFixed(1)}
							</span>
						)}
						{votesLabel && (
							<span
								class={styles.votes}
								title={`${voteCount.toLocaleString()} votes`}
							>
								{votesLabel} votes
							</span>
						)}
					</span>
				)}
			</span>

			{/* Row 2: the remaining context. */}
			<span class={styles.infoRow}>
				<span class={styles.infoLeft}>
					{runtimeLabel && (
						<span class={styles.metaPillMuted} title="Runtime">
							{runtimeLabel}
						</span>
					)}
					{primaryGenre && (
						<span
							class={styles.metaPillMuted}
							title={
								movie.genres && movie.genres.length > 1
									? movie.genres.join(' · ')
									: primaryGenre
							}
						>
							{primaryGenre}
						</span>
					)}
				</span>
			</span>
			{/* The matching strategy ("content-vector · embedding") is internal
			    detail — kept out of the card, still available in explanation. */}
		</>
	);

	return (
		<MediaCard
			posterUrl={movie.posterUrl ?? ''}
			alt={movie.title}
			fallbackLabel={movie.title.charAt(0)}
			posterShape="poster"
			onClick={goToDetail}
			href={`/movie/${movie.movieId}`}
			dim={!isOwned}
			noPosterHoverBorder
			class={styles.card}
			topLeft={topLeft}
			topRight={topRight}
			hoverOverlay={hoverOverlay}
			posterBadges={isOwned ? <ProcessingBadge movieId={movie.movieId} /> : null}
			belowPoster={
				watch?.hasProgress ? (
					<div class={styles.progressBar}>
						<div class={styles.progressFill} style={{ width: `${watch.percent}%` }} />
					</div>
				) : null
			}
			title={movie.title}
			subtitle={subtitle}
			caption={caption ? <span title={fullExplanation || undefined}>{caption}</span> : null}
		/>
	);
}

function formatVotes(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
	return String(n);
}

function formatRuntime(min: number): string {
	if (min >= 60) {
		const h = Math.floor(min / 60);
		const m = min % 60;
		return m > 0 ? `${h}h ${m}m` : `${h}h`;
	}
	return `${min}m`;
}
