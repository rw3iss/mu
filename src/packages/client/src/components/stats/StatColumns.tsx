import { useState } from 'preact/hooks';
import styles from './StatColumns.module.scss';

export interface StatColumn {
	id: string;
	/** Axis / tooltip label ("1999", "2026-09"). */
	label: string;
	count: number;
	href?: string | null;
}

interface StatColumnsProps {
	columns: StatColumn[];
	unit?: string;
	/** Label every Nth column on the axis (others show on hover). Default: auto. */
	labelEvery?: number;
	ariaLabel: string;
}

/**
 * Vertical column chart for a time series (titles per year, added per
 * month). One hue; each column is a link with a hover readout. The readout
 * line above the plot shows the hovered column (or the peak) so the value is
 * never color-only. Zero columns keep their slot so time stays linear.
 */
export function StatColumns({ columns, unit = 'titles', labelEvery, ariaLabel }: StatColumnsProps) {
	const [hover, setHover] = useState<StatColumn | null>(null);
	if (columns.length === 0) return null;
	const max = Math.max(...columns.map((c) => c.count), 1);
	const peak = columns.reduce((a, b) => (b.count > a.count ? b : a), columns[0]!);
	const every = labelEvery ?? Math.max(1, Math.ceil(columns.length / 12));
	const shown = hover ?? peak;
	return (
		<figure class={styles.figure} aria-label={ariaLabel}>
			<figcaption class={styles.readout}>
				<strong>{shown.label}</strong>: {shown.count.toLocaleString()} {unit}
				{!hover && <span class={styles.muted}> (peak)</span>}
			</figcaption>
			<div class={styles.plot} onMouseLeave={() => setHover(null)}>
				{columns.map((c) => {
					const h = c.count > 0 ? Math.max(2, (c.count / max) * 100) : 0;
					const inner = <span class={styles.col} style={{ height: `${h}%` }} />;
					const props = {
						class: `${styles.slot} ${hover?.id === c.id ? styles.active : ''}`,
						title: `${c.label}: ${c.count.toLocaleString()} ${unit}`,
						onMouseEnter: () => setHover(c),
						onFocus: () => setHover(c),
					};
					return c.href && c.count > 0 ? (
						<a key={c.id} href={c.href} {...props}>
							{inner}
						</a>
					) : (
						<span key={c.id} {...props}>
							{inner}
						</span>
					);
				})}
			</div>
			<div class={styles.axis} aria-hidden="true">
				{columns.map((c, i) => (
					<span key={c.id} class={styles.tick}>
						{i % every === 0 ? c.label : ''}
					</span>
				))}
			</div>
		</figure>
	);
}
