import styles from './Switch.module.scss';

export interface SwitchProps {
	checked: boolean;
	onChange: (checked: boolean) => void;
	/** Visible label text next to the switch. Omit when the row shows its own label. */
	label?: string;
	/** Accessible name when there is no visible `label`. */
	ariaLabel?: string;
	/** Id of an element that names the switch (row label). */
	ariaLabelledby?: string;
	/** Id of an element that describes the switch (row hint). */
	ariaDescribedby?: string;
	disabled?: boolean;
	id?: string;
	title?: string;
	class?: string;
}

/**
 * On/off switch. A real checkbox with `role="switch"`, so it works with the
 * keyboard (Space) and screen readers. Shows a focus ring on keyboard focus.
 */
export function Switch({
	checked,
	onChange,
	label,
	ariaLabel,
	ariaLabelledby,
	ariaDescribedby,
	disabled = false,
	id,
	title,
	class: className,
}: SwitchProps) {
	return (
		<label
			class={`${styles.switch} ${disabled ? styles.disabled : ''} ${className ?? ''}`}
			title={title}
		>
			<input
				id={id}
				type="checkbox"
				role="switch"
				class={styles.input}
				checked={checked}
				disabled={disabled}
				aria-checked={checked}
				aria-label={label ? undefined : ariaLabel}
				aria-labelledby={ariaLabelledby}
				aria-describedby={ariaDescribedby}
				onChange={(e) => onChange((e.currentTarget as HTMLInputElement).checked)}
			/>
			<span class={styles.track} aria-hidden="true" />
			{label && <span class={styles.label}>{label}</span>}
		</label>
	);
}
