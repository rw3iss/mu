import { SmartImage } from '@/components/common/SmartImage';
import { PluginSlot } from '@/plugins/PluginSlot';
import { UI } from '@/plugins/ui-slots';
import { newTabNav } from '@/utils/navigation';
import styles from './MovieListItem.module.scss';
import { MovieOptionsMenu } from './MovieOptionsMenu';
import { MovieScoreChips } from './MovieScoreChips';
import { PlayResumeButton } from './PlayResumeButton';
import { ProcessingBadge } from './ProcessingBadge';
import { RatingBadge } from './RatingBadge';
import type { MovieDisplayProps } from './types';
import { useMovieCardBehavior } from './useMovieCardBehavior';
import { WatchProgressBar } from './WatchProgressBar';

type MovieListItemProps = MovieDisplayProps;

export function MovieListItem({
	movie,
	onMovieUpdate,
	onMovieRemoved,
	selectionMode = false,
	selected = false,
	onToggleSelect,
}: MovieListItemProps) {
	const {
		onCardClick: handleClick,
		onPlayFromStart: handlePlay,
		onResume: handleResume,
		href,
	} = useMovieCardBehavior(movie, selectionMode, onToggleSelect);
	const navHandlers = href ? newTabNav(href, handleClick) : { onClick: handleClick };

	const rating = movie.rating ?? 0;

	const formattedDate = movie.addedAt
		? new Date(movie.addedAt).toLocaleDateString('en-US', {
				month: 'short',
				day: 'numeric',
				year: 'numeric',
			})
		: null;

	const runtimeMin =
		movie.runtime || (movie.durationSeconds ? Math.round(movie.durationSeconds / 60) : 0);
	const runtimeStr = runtimeMin
		? runtimeMin >= 60
			? `${Math.floor(runtimeMin / 60)}h ${runtimeMin % 60}m`
			: `${runtimeMin}m`
		: null;
	const yearParts = [movie.year, runtimeStr].filter(Boolean);

	return (
		<div
			class={`${styles.row} ${movie.hidden ? styles.hidden : ''} ${selectionMode ? styles.selectable : ''} ${selected ? styles.selected : ''}`}
			{...navHandlers}
			role="button"
			tabIndex={0}
		>
			{selectionMode && (
				<div class={`${styles.checkbox} ${selected ? styles.checkboxChecked : ''}`}>
					{selected && '\u2713'}
				</div>
			)}
			<div class={styles.poster}>
				<SmartImage
					src={movie.posterUrl}
					alt={`${movie.title} poster`}
					imgClass={styles.posterImage}
					fallbackLabel={movie.title}
					iconOnly
				/>
				<ProcessingBadge movieId={movie.id} compact />
				<WatchProgressBar
					movie={movie}
					class={styles.progressBar}
					fillClass={styles.progressFill}
				/>
			</div>

			<div class={styles.info}>
				{/* Row 1: title with year stacked beneath it (fills), options right */}
				<div class={styles.titleRow}>
					<div class={styles.titleBlock}>
						<span class={styles.title}>
							{movie.title}
							{movie.hidden && <span class={styles.hiddenTag}>Hidden</span>}
						</span>
						{yearParts.length > 0 && (
							<span class={styles.year}>
								{yearParts.map((part, i) => (
									<>
										{i > 0 && <span class={styles.dot}>·</span>}
										{part}
									</>
								))}
							</span>
						)}
					</div>
					{!selectionMode && !movie.remoteOrigin && (
						<MovieOptionsMenu
							movie={movie}
							onMovieUpdate={onMovieUpdate}
							onMovieRemoved={onMovieRemoved}
							compact
						/>
					)}
				</div>

				{/* Row 2: meta column (fills) + play/resume on the right */}
				<div class={styles.secondRow}>
					<div class={styles.metaCol}>
						{formattedDate && (
							<div class={styles.metaLine}>
								<span>Added {formattedDate}</span>
							</div>
						)}
						<div class={styles.metaLine}>
							<RatingBadge value={rating} class={styles.ratingChip} />
							<MovieScoreChips movie={movie} />
						</div>
					</div>
					<div class={styles.actions}>
						<PluginSlot name={UI.MOVIE_ITEM_RATING} context={{ movie }} />
						{!selectionMode && (
							<PlayResumeButton
								movie={movie}
								size="sm"
								onPlay={handlePlay}
								onResume={handleResume}
							/>
						)}
					</div>
				</div>
			</div>
		</div>
	);
}
