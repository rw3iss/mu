import { useEffect, useRef, useState } from 'preact/hooks';
import { route } from 'preact-router';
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
 *
 * Keyboard: the plot is ONE tab stop (columns are `tabIndex=-1`); Arrow
 * Left/Right/Home/End move the readout, Enter opens the column's link.
 * Axis labels thin out to fit the measured width.
 */
export function StatColumns({ columns, unit = 'titles', labelEvery, ariaLabel }: StatColumnsProps) {
	const [hover, setHover] = useState<StatColumn | null>(null);
	const [width, setWidth] = useState(0);
	const plotRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const el = plotRef.current;
		if (!el || typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0));
		ro.observe(el);
		return () => ro.disconnect();
	}, [columns.length > 0]);

	if (columns.length === 0) return null;
	const max = Math.max(...columns.map((c) => c.count), 1);
	const peak = columns.reduce((a, b) => (b.count > a.count ? b : a), columns[0]!);
	const every = labelEvery ?? autoLabelEvery(columns, width);
	const shown = hover ?? peak;

	const onKeyDown = (e: KeyboardEvent) => {
		const i = hover ? columns.findIndex((c) => c.id === hover.id) : -1;
		let next: number | null = null;
		if (e.key === 'ArrowRight') next = i < 0 ? 0 : Math.min(columns.length - 1, i + 1);
		else if (e.key === 'ArrowLeft') next = i < 0 ? columns.length - 1 : Math.max(0, i - 1);
		else if (e.key === 'Home') next = 0;
		else if (e.key === 'End') next = columns.length - 1;
		else if (e.key === 'Enter' && hover?.href && hover.count > 0) {
			e.preventDefault();
			route(hover.href);
			return;
		}
		if (next === null) return;
		e.preventDefault();
		setHover(columns[next] ?? null);
	};

	return (
		<figure class={styles.figure} aria-label={ariaLabel}>
			<figcaption class={styles.readout} aria-live="polite">
				<strong>{shown.label}</strong>: {shown.count.toLocaleString()} {unit}
				{!hover && <span class={styles.muted}> (peak)</span>}
			</figcaption>
			<div
				ref={plotRef}
				class={styles.plot}
				role="group"
				aria-label={`${ariaLabel}. Use the arrow keys to read each column, Enter to open it.`}
				// biome-ignore lint/a11y/noNoninteractiveTabindex: one tab stop for arrow-key reading of the columns
				tabIndex={0}
				onKeyDown={onKeyDown}
				onMouseLeave={() => setHover(null)}
				onBlur={() => setHover(null)}
			>
				{columns.map((c) => {
					const h = c.count > 0 ? Math.max(2, (c.count / max) * 100) : 0;
					const inner = <span class={styles.col} style={{ height: `${h}%` }} />;
					const props = {
						class: `${styles.slot} ${hover?.id === c.id ? styles.active : ''}`,
						title: `${c.label}: ${c.count.toLocaleString()} ${unit}`,
						tabIndex: -1,
						onMouseEnter: () => setHover(c),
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

/** Rough px per axis label: ~7px a character at font-size-xs + a gap. */
const LABEL_CHAR_PX = 7;
const LABEL_GAP_PX = 12;

/**
 * Label every Nth column so labels never overlap. Before the first measure
 * (width 0) it falls back to at most 12 labels.
 */
function autoLabelEvery(columns: StatColumn[], width: number): number {
	if (width <= 0) return Math.max(1, Math.ceil(columns.length / 12));
	const longest = columns.reduce((n, c) => Math.max(n, c.label.length), 1);
	const labelPx = longest * LABEL_CHAR_PX + LABEL_GAP_PX;
	const fit = Math.max(1, Math.floor(width / labelPx));
	return Math.max(1, Math.ceil(columns.length / fit));
}
