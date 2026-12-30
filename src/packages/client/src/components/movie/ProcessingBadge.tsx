import { useTranscodeStatus } from '@/hooks/useTranscodeStatus';
import styles from './ProcessingBadge.module.scss';

/**
 * "Processing 42%" strip across the top of a movie's poster/thumbnail while a
 * pre-transcode or MP4-conversion job is queued or running for it. Reads the
 * shared `processing.state` (fetched at start, kept live by `job:*` WS events),
 * so it clears by itself when the job finishes. The parent must be
 * `position: relative`.
 */
export function ProcessingBadge({ movieId }: { movieId: string | null | undefined }) {
	const { isProcessing, progress } = useTranscodeStatus(movieId);
	if (!isProcessing) return null;
	return (
		<div class={styles.strip} role="status">
			Processing{progress != null ? ` ${progress}%` : '…'}
		</div>
	);
}
