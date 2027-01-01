import { Icon } from '@/components/common/Icon';
import { filters, setFilters } from '@/state/library.state';
import { describeFilters, EMPTY_FILTERS } from '@/state/libraryUrlFilters';
import styles from './ActiveFilterChips.module.scss';

/**
 * Row of removable chips, one per active Library filter (genre, year, cast,
 * studio, language, …) plus "Clear all". Hidden when no filter is set.
 */
export function ActiveFilterChips() {
	const chips = describeFilters(filters.value);
	if (chips.length === 0) return null;
	return (
		<div class={styles.row} role="group" aria-label="Active filters">
			{chips.map((chip) => (
				<button
					key={chip.id}
					type="button"
					class={styles.chip}
					onClick={() => setFilters(chip.clear)}
					title="Remove this filter"
				>
					<span>{chip.label}</span>
					<Icon name="x" size={12} />
				</button>
			))}
			{chips.length > 1 && (
				<button
					type="button"
					class={styles.clear}
					onClick={() => setFilters({ ...EMPTY_FILTERS })}
				>
					Clear all
				</button>
			)}
		</div>
	);
}
