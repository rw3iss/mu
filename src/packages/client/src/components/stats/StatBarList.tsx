import { useState } from 'preact/hooks';
import { SmartImage } from '@/components/common/SmartImage';
import styles from './StatBarList.module.scss';

export interface StatBarRow {
	id: string;
	label: string;
	count: number;
	/** Where the label goes (a person page, a filtered Library). */
	labelHref?: string | null;
	/** Where the count goes (the filtered Library). Defaults to `labelHref`. */
	countHref?: string | null;
	/** Small round image before the label (people). */
	imageUrl?: string | null;
	/** Shown after the label, muted (for example "top 5 billed"). */
	note?: string;
}

interface StatBarListProps {
	rows: StatBarRow[];
	/** Rows shown before "Show more". Default 10. */
	initial?: number;
	/** Unit word after the count in the tooltip ("titles"). */
	unit?: string;
	/** Show a round image column (people lists). */
	withImages?: boolean;
	/** Text when there are no rows. */
	emptyText?: string;
}

/**
 * Horizontal bar list: label, a single-hue bar scaled to the largest row, and
 * the count. Label and count are links when hrefs are given. One series, so
 * no legend; the count is always printed, so the bar is never the only cue.
 */
export function StatBarList({
	rows,
	initial = 10,
	unit = 'titles',
	withImages = false,
	emptyText = 'No data yet.',
}: StatBarListProps) {
	const [expanded, setExpanded] = useState(false);
	if (rows.length === 0) return <p class={styles.empty}>{emptyText}</p>;
	const max = Math.max(...rows.map((r) => r.count), 1);
	const shown = expanded ? rows : rows.slice(0, initial);
	return (
		<div class={styles.wrap}>
			<ol class={`${styles.list} ${withImages ? styles.withImages : ''}`}>
				{shown.map((row) => {
					const countHref = row.countHref === undefined ? row.labelHref : row.countHref;
					const pct = Math.max(1.5, (row.count / max) * 100);
					const tip = `${row.label}: ${row.count.toLocaleString()} ${unit}`;
					return (
						<li key={row.id} class={styles.row} title={tip}>
							{withImages && (
								<span class={styles.avatar}>
									{row.imageUrl ? (
										<SmartImage
											src={row.imageUrl}
											alt=""
											iconOnly
											class={styles.img}
											imgClass={styles.imgEl}
										/>
									) : (
										<span class={styles.initial}>{row.label.charAt(0)}</span>
									)}
								</span>
							)}
							<span class={styles.label}>
								{row.labelHref ? (
									<a href={row.labelHref}>{row.label}</a>
								) : (
									row.label
								)}
								{row.note && <span class={styles.note}>{row.note}</span>}
							</span>
							<span class={styles.track} aria-hidden="true">
								<span class={styles.bar} style={{ width: `${pct}%` }} />
							</span>
							<span class={styles.count}>
								{countHref ? (
									<a
										href={countHref}
										aria-label={`Show the ${row.count} ${unit} in the library`}
									>
										{row.count.toLocaleString()}
									</a>
								) : (
									row.count.toLocaleString()
								)}
							</span>
						</li>
					);
				})}
			</ol>
			{rows.length > initial && (
				<button type="button" class={styles.more} onClick={() => setExpanded(!expanded)}>
					{expanded ? 'Show less' : `Show all ${rows.length}`}
				</button>
			)}
		</div>
	);
}
