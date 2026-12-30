import type { ComponentChildren } from 'preact';
import { Icon } from '@/components/common/Icon';
import type { ZoomState } from '@/hooks/useZoom';
import styles from './ZoomControl.module.scss';

/**
 * − A + zoom widget. The "A" is drawn at the current scale; clicking it goes
 * back to the theme size. Pair with <ZoomArea> around the content it scales.
 */
export function ZoomControl({ zoom, class: className }: { zoom: ZoomState; class?: string }) {
	const percent = Math.round(zoom.scale * 100);
	return (
		<div
			class={`${styles.zoom} ${className ?? ''}`}
			role="group"
			aria-label={`Card size ${percent}%`}
		>
			<button
				type="button"
				class={styles.btn}
				onClick={() => zoom.setLevel(zoom.level - 1)}
				disabled={zoom.level <= zoom.min}
				aria-label="Smaller cards"
				title="Smaller cards"
			>
				<Icon name="minus" size={14} />
			</button>
			<button
				type="button"
				class={styles.glyph}
				onClick={() => zoom.setLevel(zoom.base)}
				title={`Card size ${percent}% (click to reset)`}
				aria-label={`Reset card size (now ${percent}%)`}
			>
				<span style={{ fontSize: `${zoom.scale}em` }}>A</span>
			</button>
			<button
				type="button"
				class={styles.btn}
				onClick={() => zoom.setLevel(zoom.level + 1)}
				disabled={zoom.level >= zoom.max}
				aria-label="Larger cards"
				title="Larger cards"
			>
				<Icon name="plus" size={14} />
			</button>
		</div>
	);
}

/** Scales everything inside it (cards, text, padding) by the zoom factor. */
export function ZoomArea({
	zoom,
	class: className,
	children,
}: {
	zoom: ZoomState;
	class?: string;
	children: ComponentChildren;
}) {
	return (
		<div
			class={`${styles.area} ${className ?? ''}`}
			style={{ '--content-zoom': String(zoom.scale) }}
		>
			{children}
		</div>
	);
}
