import { useTranscodeStatus } from '@/hooks/useTranscodeStatus';
import styles from './ProcessingBadge.module.scss';

/**
 * "Processing 42%" strip across the top of a movie's poster/thumbnail while a
 * pre-transcode or MP4-conversion job is queued or running for it. Reads the
 * shared `processing.state` (fetched at start, kept live by `job:*` WS events),
 * so it clears by itself when the job finishes. The parent must be
 * `position: relative`.
 *
 * Not a live region: every card has one, so announcing each update would
 * flood screen readers.
 *
 * `compact` shows the percent only (small posters, e.g. list rows); the word
 * "Processing" stays available to screen readers.
 */
export function ProcessingBadge({
	movieId,
	compact = false,
}: {
	movieId: string | null | undefined;
	compact?: boolean;
}) {
	const { isProcessing, progress } = useTranscodeStatus(movieId);
	if (!isProcessing) return null;
	const pct = progress != null ? ` ${progress}%` : '…';
	return (
		<div class={styles.strip} title={`Processing${pct}`}>
			{compact ? <span class="sr-only">Processing</span> : 'Processing'}
			{compact ? pct.trim() : pct}
		</div>
	);
}
