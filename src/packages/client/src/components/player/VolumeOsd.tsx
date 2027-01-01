import { useEffect, useState } from 'preact/hooks';
import { isMuted, volume } from '@/state/player.state';
import { volumeOsdTick } from '@/state/volumeOsd.state';
import { VolumeIcon } from './controls/VolumeControl';
import styles from './VolumeOsd.module.scss';

const SHOW_MS = 1200;

/**
 * On-screen volume readout shown over the video for a moment after the
 * volume changes by wheel or arrow keys (icon, percent, level bar).
 */
export function VolumeOsd() {
	const tick = volumeOsdTick.value;
	const [visible, setVisible] = useState(false);

	useEffect(() => {
		if (tick === 0) return;
		setVisible(true);
		const t = window.setTimeout(() => setVisible(false), SHOW_MS);
		return () => window.clearTimeout(t);
	}, [tick]);

	const pct = isMuted.value ? 0 : Math.round(volume.value * 100);
	return (
		<div
			class={`${styles.osd} ${visible ? styles.visible : ''}`}
			role="status"
			aria-live="polite"
			aria-hidden={!visible}
		>
			<VolumeIcon />
			<span class={styles.bar} aria-hidden="true">
				<span class={styles.fill} style={{ width: `${pct}%` }} />
			</span>
			<span class={styles.value}>{isMuted.value ? 'Muted' : `${pct}%`}</span>
		</div>
	);
}
