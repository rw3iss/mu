import { API_SCOPES, type ApiScope, SCOPE_PRESETS } from '@mu/shared';
import styles from './Developer.module.scss';

interface ScopePickerProps {
	value: ApiScope[];
	onChange: (scopes: ApiScope[]) => void;
	/** Scopes that can be picked (role / app limits); others are shown disabled. */
	allowed: readonly ApiScope[];
	/** Show the preset chips. */
	presets?: boolean;
	disabled?: boolean;
}

/** Checkbox list of API scopes with optional presets. Shared by tokens, apps and /link. */
export function ScopePicker({
	value,
	onChange,
	allowed,
	presets = true,
	disabled,
}: ScopePickerProps) {
	const set = new Set(value);
	const toggle = (id: ApiScope) => {
		const next = new Set(set);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		onChange(API_SCOPES.map((s) => s.id).filter((s) => next.has(s)));
	};
	return (
		<div class={styles.scopePicker}>
			{presets && (
				<div class={styles.presets}>
					{SCOPE_PRESETS.map((p) => {
						const scopes = p.scopes.filter((s) => allowed.includes(s));
						const active =
							scopes.length === value.length && scopes.every((s) => set.has(s));
						return (
							<button
								key={p.id}
								type="button"
								class={`${styles.preset} ${active ? styles.presetActive : ''}`}
								disabled={disabled}
								onClick={() => onChange(scopes)}
							>
								{p.label}
							</button>
						);
					})}
				</div>
			)}
			<ul class={styles.scopeList}>
				{API_SCOPES.map((s) => {
					const can = allowed.includes(s.id);
					return (
						<li
							key={s.id}
							class={`${styles.scopeRow} ${can ? '' : styles.scopeBlocked}`}
						>
							<label>
								<input
									type="checkbox"
									checked={can && set.has(s.id)}
									disabled={disabled || !can}
									onChange={() => toggle(s.id)}
								/>
								<span class={styles.scopeName}>
									{s.label} <code>{s.id}</code>
								</span>
								<span class={styles.scopeDesc}>
									{can
										? s.description
										: `${s.description} — not available for this role or app`}
								</span>
							</label>
						</li>
					);
				})}
			</ul>
		</div>
	);
}

export function ScopeChips({ scopes }: { scopes: readonly string[] }) {
	return (
		<span class={styles.chips}>
			{scopes.map((s) => (
				<code key={s} class={styles.chip}>
					{s}
				</code>
			))}
		</span>
	);
}
