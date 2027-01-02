import type { Movie } from '@/state/library.state';
import { shownRatings } from '@/state/ratingDisplay.state';
import styles from './MovieScoreChips.module.scss';
import { shouldShowMuRating } from './mu-rating';
import { RatingBadge } from './RatingBadge';

/**
 * Compact external-score chips for movie cards.
 *
 * Each chip is a single brand-coloured pill containing ONLY the numeric
 * score. The provider name + vote count live in the native browser
 * tooltip (title attribute) so the row stays dense while still being
 * discoverable on hover.
 *
 * Format inside the chip:
 *   IMDb  → "7.3"           (0-10 scale)
 *   RT    → "78"            (0-100 scale, % implied by red chip colour)
 *   MC    → "75"            (0-100 scale, /100 implied by green chip colour)
 *
 * Tooltip:
 *   "IMDB: 7.3 (40k votes)" / "IMDB: 7.3" if vote count missing
 *   "RT: 78%"
 *   "MC: 75/100"
 *
 * Mu (member average) leads the row when a member other than the viewer
 * rated it (`shouldShowMuRating`; pass `viewerRated` when the card knows).
 * Each provider follows the user's Settings → General → Ratings toggles
 * (`shownRatings`).
 *
 * Returns null when no scores are available so callers don't have to gate.
 */
interface MovieScoreChipsProps {
	movie: Pick<
		Movie,
		'imdbRating' | 'imdbVotes' | 'rtRating' | 'metacriticRating' | 'muRating' | 'muRatingCount'
	> & {
		/** TMDB score + votes. Often the ONLY rating on a not-in-library title. */
		tmdbRating?: number | null;
		tmdbVotes?: number | null;
	};
	/** True/false when the card knows whether the viewer rated this movie. */
	viewerRated?: boolean;
	/**
	 * The viewer's own rating (0–10). Shown first, stacked above the Mu
	 * average when both show. Also implies `viewerRated`.
	 */
	userRating?: number | null;
}

export function MovieScoreChips({ movie, viewerRated, userRating }: MovieScoreChipsProps) {
	const mine = userRating && userRating > 0 ? userRating : null;
	const rated = viewerRated ?? (userRating != null ? mine != null : undefined);
	const show = shownRatings.value;
	const pick = (on: boolean, v: number | null | undefined) => (on && v && v > 0 ? v : null);
	const muCount = movie.muRatingCount ?? 0;
	const mu =
		show.mu && movie.muRating != null && shouldShowMuRating(muCount, rated)
			? movie.muRating
			: null;
	const imdb = pick(show.imdb, movie.imdbRating);
	const imdbVotes = movie.imdbVotes && movie.imdbVotes > 0 ? movie.imdbVotes : null;
	const rt = pick(show.rt, movie.rtRating);
	const mc = pick(show.mc, movie.metacriticRating);
	const tmdb = pick(show.tmdb, movie.tmdbRating);
	const tmdbVotes = movie.tmdbVotes && movie.tmdbVotes > 0 ? movie.tmdbVotes : null;

	if (mine == null && mu == null && imdb == null && rt == null && mc == null && tmdb == null)
		return null;

	return (
		<>
			{(mine != null || mu != null) && (
				// Mu column: your rating on top, the member average below.
				<span class={styles.muStack}>
					{mine != null && <RatingBadge value={mine} />}
					{mu != null && (
						<span
							class={`${styles.chip} ${styles.mu}`}
							title={`Mu: ${mu.toFixed(1)} (${muCount} member ${muCount === 1 ? 'rating' : 'ratings'})`}
						>
							{mu.toFixed(1)}
						</span>
					)}
				</span>
			)}
			{imdb != null && (
				<span
					class={`${styles.chip} ${styles.imdb}`}
					title={
						imdbVotes != null
							? `IMDB: ${imdb.toFixed(1)} (${formatVotes(imdbVotes)} votes)`
							: `IMDB: ${imdb.toFixed(1)}`
					}
				>
					{imdb.toFixed(1)}
				</span>
			)}
			{rt != null && (
				<span class={`${styles.chip} ${styles.rt}`} title={`RT: ${rt}%`}>
					{rt}
				</span>
			)}
			{mc != null && (
				<span class={`${styles.chip} ${styles.mc}`} title={`MC: ${mc}/100`}>
					{mc}
				</span>
			)}
			{tmdb != null && (
				<span
					class={`${styles.chip} ${styles.tmdb}`}
					title={
						tmdbVotes != null
							? `TMDB: ${tmdb.toFixed(1)} (${formatVotes(tmdbVotes)} votes)`
							: `TMDB: ${tmdb.toFixed(1)}`
					}
				>
					{tmdb.toFixed(1)}
				</span>
			)}
		</>
	);
}

/** Compact vote count: 1234 -> "1k", 1_250_000 -> "1.3M". */
export function formatVotes(n: number): string {
	if (n >= 1_000_000) {
		const m = n / 1_000_000;
		return `${m >= 10 ? Math.round(m) : m.toFixed(1).replace(/\.0$/, '')}M`;
	}
	if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
	return String(n);
}
