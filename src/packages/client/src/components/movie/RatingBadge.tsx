import { JSX } from 'preact';
import { getRatingColor } from '@/utils/rating-color';
import styles from './RatingBadge.module.scss';

interface RatingBadgeProps {
	value: number;
	/** Extra class for positioning / sizing. */
	class?: string;
	/** Extra inline style. */
	style?: JSX.CSSProperties;
	/** Tooltip; defaults to "Your rating: N". */
	title?: string;
}

/**
 * The viewer's own rating: a larger number tinted by score (red → yellow →
 * green) plus a small ★, no chip background. Returns null when value <= 0
 * so callers don't have to gate it.
 */
export function RatingBadge({ value, class: className, style, title }: RatingBadgeProps) {
	if (value <= 0) return null;
	return (
		<span
			class={`${styles.mine} ${className ?? ''}`}
			style={{ color: getRatingColor(value), ...style }}
			title={title ?? `Your rating: ${value.toFixed(1)}`}
		>
			{value.toFixed(1)}
			<span class={styles.star} aria-hidden="true">
				★
			</span>
		</span>
	);
}
