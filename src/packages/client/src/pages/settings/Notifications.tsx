import { useState } from 'preact/hooks';
import { Switch } from '@/components/common/Switch';
import styles from '../Settings.module.scss';

/**
 * Notifications tab — two boolean toggles, persisted directly to
 * localStorage (no server round-trip). The `shouldNotify*` helpers
 * in `notifications.state.ts` read these same keys.
 *
 * Extracted from Settings.tsx per the audit's Phase C plan.
 */
export function Notifications() {
	const [notifyScanResults, setNotifyScanResults] = useState(
		() => localStorage.getItem('mu_notify_scan') !== 'false',
	);
	const [notifyPlaylist, setNotifyPlaylist] = useState(
		() => localStorage.getItem('mu_notify_playlist') !== 'false',
	);
	const [notifyComments, setNotifyComments] = useState(
		() => localStorage.getItem('mu_notify_comments') !== 'false',
	);

	return (
		<div class={styles.panel}>
			<h2 class={styles.panelTitle}>Notifications</h2>

			<div class={styles.settingRow}>
				<div class={styles.settingInfo}>
					<span class={styles.settingLabel}>Notify for scan results</span>
					<span class={styles.settingDescription}>
						Show toast notifications when library scans start, complete, or fail
					</span>
				</div>
				<Switch
					checked={notifyScanResults}
					onChange={(checked) => {
						setNotifyScanResults(checked);
						localStorage.setItem('mu_notify_scan', String(checked));
					}}
					ariaLabel="Notify for scan results"
				/>
			</div>

			<div class={styles.settingRow}>
				<div class={styles.settingInfo}>
					<span class={styles.settingLabel}>
						Notify for comment replies and reactions
					</span>
					<span class={styles.settingDescription}>
						Show a toast when someone replies to or reacts to your comments
					</span>
				</div>
				<Switch
					checked={notifyComments}
					onChange={(checked) => {
						setNotifyComments(checked);
						localStorage.setItem('mu_notify_comments', String(checked));
					}}
					ariaLabel="Notify for comment replies and reactions"
				/>
			</div>

			<div class={styles.settingRow}>
				<div class={styles.settingInfo}>
					<span class={styles.settingLabel}>Notify for playlist changes</span>
					<span class={styles.settingDescription}>
						Show toast notifications when movies are added to or removed from playlists
					</span>
				</div>
				<Switch
					checked={notifyPlaylist}
					onChange={(checked) => {
						setNotifyPlaylist(checked);
						localStorage.setItem('mu_notify_playlist', String(checked));
					}}
					ariaLabel="Notify for playlist changes"
				/>
			</div>
		</div>
	);
}
