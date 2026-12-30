import { useEffect } from 'preact/hooks';
import { MediaCard } from '@/components/common/MediaCard';
import gridStyles from '@/components/movie/MovieGrid.module.scss';
import {
	restoreUploadingMovies,
	type UploadingMovie,
	uploadingMovies,
	uploadPercent,
} from '@/state/uploadingMovies.state';
import styles from './UploadingMovies.module.scss';

function statusLabel(m: UploadingMovie): string {
	switch (m.phase) {
		case 'uploading':
			return `Uploading ${uploadPercent(m)}%`;
		case 'processing':
			return 'Processing…';
		case 'skipped':
			return 'Not added';
	}
}

function UploadingMovieCard({ movie }: { movie: UploadingMovie }) {
	const pct = uploadPercent(movie);
	return (
		<MediaCard
			posterUrl={movie.posterUrl ?? ''}
			alt={movie.title}
			fallbackLabel={movie.title.charAt(0)}
			posterShape="poster"
			class={`${styles.card} ${movie.phase === 'skipped' ? styles.skipped : ''}`}
			noPosterHoverBorder
			posterBadges={
				<>
					<div
						class={`${styles.status} ${movie.phase === 'processing' ? styles.pulse : ''}`}
						title={
							movie.phase === 'skipped'
								? 'The scan did not add this file (too short, or not a movie).'
								: movie.relativePath
						}
					>
						{statusLabel(movie)}
					</div>
					{movie.phase === 'uploading' && (
						<div class={styles.progressTrack}>
							<div class={styles.progressFill} style={{ width: `${pct}%` }} />
						</div>
					)}
				</>
			}
			title={movie.title}
			subtitle={movie.year ? String(movie.year) : undefined}
		/>
	);
}

/**
 * "Uploading" placeholder cards shown at the top of the Library while a
 * movie upload runs; each becomes the real card once the scan imports it.
 */
export function UploadingMovies() {
	useEffect(() => {
		void restoreUploadingMovies();
	}, []);
	const list = uploadingMovies.value;
	if (list.length === 0) return null;
	return (
		<section class={styles.section} aria-label="Uploading movies">
			<div class={gridStyles.grid}>
				{list.map((m) => (
					<UploadingMovieCard key={`${m.uploadId}:${m.relativePath}`} movie={m} />
				))}
			</div>
		</section>
	);
}
