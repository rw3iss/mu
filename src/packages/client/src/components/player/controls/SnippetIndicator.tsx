import { globalMovie } from '@/state/globalPlayer.state';
import {
	isRecordingSnippet,
	openOrStartSnippet,
	recordedSnippet,
	snippetElapsed,
	snippetToolEnabled,
	stopSnippet,
} from '@/state/snippet-recorder.state';
import styles from '../PlayerControls.module.scss';

/**
 * Record button — left of Info. While recording it pulses red and becomes a
 * Stop button on hover. Once used it stays in the toolbar, dimmed: a click
 * reopens the stored clip's dialog, or starts a new recording when there is
 * no clip. "Hide Record Button" in the settings menu removes it.
 */
export function SnippetIndicator() {
	if (isRecordingSnippet.value) {
		const t = snippetElapsed.value;
		return (
			<button
				class={`${styles.controlBtn} ${styles.recBtn}`}
				onClick={() => stopSnippet()}
				aria-label="Stop recording"
				title={`Recording ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')} — click to stop`}
			>
				<span class={styles.recDot} />
				<svg
					class={styles.recStop}
					width="14"
					height="14"
					viewBox="0 0 24 24"
					fill="currentColor"
				>
					<rect x="6" y="6" width="12" height="12" rx="2" />
				</svg>
			</button>
		);
	}
	if (!snippetToolEnabled.value) return null;
	const hasClip = !!recordedSnippet.value;
	return (
		<button
			class={`${styles.controlBtn} ${styles.recBtn} ${styles.recIdle}`}
			onClick={() => openOrStartSnippet(globalMovie.value?.title)}
			aria-label={hasClip ? 'Open recorded snippet' : 'Record snippet'}
			title={hasClip ? 'Open the last recorded snippet' : 'Record a snippet'}
		>
			<span class={styles.recDotIdle} />
			{hasClip && <span class={styles.recClipMark} />}
		</button>
	);
}
