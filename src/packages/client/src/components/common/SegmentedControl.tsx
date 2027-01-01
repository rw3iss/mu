import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';
import styles from './SegmentedControl.module.scss';

export interface SegmentedOption<T extends string> {
	value: T;
	label: ComponentChildren;
	/** Tooltip (also a fuller name when the label is short). */
	title?: string;
	/** Accessible name when the label is an icon or shortened. */
	ariaLabel?: string;
}

interface SegmentedControlProps<T extends string> {
	value: T;
	options: readonly SegmentedOption<T>[];
	/**
	 * Called on every segment click (also for the already-active one, so a
	 * caller can treat a re-click as an action) and on arrow-key moves.
	 */
	onChange: (value: T) => void;
	size?: 'sm' | 'md';
	ariaLabel?: string;
	/** Extra class on the group element. */
	class?: string;
	/**
	 * Replace the built-in classes to keep a bespoke look (the focus ring and
	 * keyboard behavior stay).
	 */
	classes?: { root?: string; segment?: string; active?: string };
}

/**
 * Single-choice segmented control (`role="radiogroup"`). Roving tabindex:
 * the group is one tab stop; Arrow Left/Right (and Up/Down), Home and End
 * move and select.
 */
export function SegmentedControl<T extends string>({
	value,
	options,
	onChange,
	size = 'md',
	ariaLabel,
	class: cls = '',
	classes = {},
}: SegmentedControlProps<T>) {
	const groupRef = useRef<HTMLDivElement>(null);
	const activeIndex = Math.max(
		0,
		options.findIndex((o) => o.value === value),
	);

	const select = (index: number) => {
		const o = options[index];
		if (!o) return;
		onChange(o.value);
		const buttons = groupRef.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
		buttons?.[index]?.focus();
	};

	const onKeyDown = (e: KeyboardEvent) => {
		const last = options.length - 1;
		let next: number | null = null;
		switch (e.key) {
			case 'ArrowRight':
			case 'ArrowDown':
				next = activeIndex >= last ? 0 : activeIndex + 1;
				break;
			case 'ArrowLeft':
			case 'ArrowUp':
				next = activeIndex <= 0 ? last : activeIndex - 1;
				break;
			case 'Home':
				next = 0;
				break;
			case 'End':
				next = last;
				break;
		}
		if (next === null) return;
		e.preventDefault();
		e.stopPropagation();
		select(next);
	};

	const rootClass = classes.root ?? `${styles.root} ${size === 'sm' ? styles.sm : ''}`;
	const segmentClass = classes.segment ?? styles.segment;
	const activeClass = classes.active ?? styles.active;

	return (
		<div
			ref={groupRef}
			class={`${rootClass} ${cls}`}
			role="radiogroup"
			aria-label={ariaLabel}
			onKeyDown={onKeyDown}
		>
			{options.map((o, i) => {
				const checked = i === activeIndex && o.value === value;
				return (
					<button
						key={o.value}
						type="button"
						role="radio"
						aria-checked={checked}
						aria-label={o.ariaLabel}
						title={o.title}
						tabIndex={i === activeIndex ? 0 : -1}
						class={`${segmentClass} ${styles.focusable} ${checked ? activeClass : ''}`}
						onClick={(e) => {
							// Don't toggle a collapsible parent (e.g. a Panel header).
							e.stopPropagation();
							onChange(o.value);
						}}
					>
						{o.label}
					</button>
				);
			})}
		</div>
	);
}
