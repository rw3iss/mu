import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import { Icon } from '@/components/common/Icon';
import { moviesService } from '@/services/movies.service';
import styles from './DirectorFilterInput.module.scss';

interface DirectorFilterInputProps {
	/** The applied director (exact name), or undefined. */
	value: string | undefined;
	/** Apply a director, or clear with `undefined`. */
	onChange: (director: string | undefined) => void;
}

const MAX_SUGGESTIONS = 8;

/** Lazily loaded once per page load; the list changes rarely. */
let directorsPromise: Promise<{ name: string; count: number }[]> | null = null;
function loadDirectors() {
	directorsPromise ??= moviesService.getDirectors().catch(() => {
		directorsPromise = null;
		return [];
	});
	return directorsPromise;
}

/**
 * Library "Director" filter: a text field with a suggestion list of the
 * library's directors (name + movie count, most prolific first). Picking a
 * suggestion — or Enter on a name that matches one — applies the filter;
 * the × clears it. Keyboard: ↑/↓ move, Enter picks, Escape closes.
 */
export function DirectorFilterInput({ value, onChange }: DirectorFilterInputProps) {
	const [directors, setDirectors] = useState<{ name: string; count: number }[]>([]);
	const [draft, setDraft] = useState(value ?? '');
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const listId = useId();
	const blurTimer = useRef<number | null>(null);

	useEffect(() => {
		loadDirectors().then(setDirectors);
	}, []);
	// Follow outside changes (chip removed, URL filter applied).
	useEffect(() => setDraft(value ?? ''), [value]);

	const matches = useMemo(() => {
		const q = draft.trim().toLowerCase();
		if (!q) return directors.slice(0, MAX_SUGGESTIONS);
		const starts: typeof directors = [];
		const contains: typeof directors = [];
		for (const d of directors) {
			const n = d.name.toLowerCase();
			if (n.startsWith(q) || n.includes(` ${q}`)) starts.push(d);
			else if (n.includes(q)) contains.push(d);
			if (starts.length >= MAX_SUGGESTIONS) break;
		}
		return [...starts, ...contains].slice(0, MAX_SUGGESTIONS);
	}, [draft, directors]);

	const pick = (name: string) => {
		setDraft(name);
		setOpen(false);
		if (name !== value) onChange(name);
	};

	const commitDraft = () => {
		const q = draft.trim();
		if (!q) {
			if (value) onChange(undefined);
			return;
		}
		const exact = directors.find((d) => d.name.toLowerCase() === q.toLowerCase());
		if (exact) pick(exact.name);
		else if (matches[0]) pick(matches[0].name);
	};

	const onKeyDown = (e: KeyboardEvent) => {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			setOpen(true);
			setActive((i) => Math.min(i + 1, Math.max(0, matches.length - 1)));
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			setActive((i) => Math.max(i - 1, 0));
		} else if (e.key === 'Enter') {
			e.preventDefault();
			const m = open ? matches[active] : undefined;
			if (m) pick(m.name);
			else commitDraft();
		} else if (e.key === 'Escape') {
			setOpen(false);
			setDraft(value ?? '');
		}
	};

	const showList = open && matches.length > 0;

	return (
		<div class={styles.wrap}>
			<input
				type="text"
				class={styles.input}
				placeholder="Any director"
				aria-label="Director"
				role="combobox"
				aria-expanded={showList}
				aria-controls={listId}
				aria-autocomplete="list"
				aria-activedescendant={showList ? `${listId}-${active}` : undefined}
				value={draft}
				onInput={(e) => {
					setDraft((e.target as HTMLInputElement).value);
					setActive(0);
					setOpen(true);
				}}
				onFocus={() => setOpen(true)}
				onBlur={() => {
					// Let a click on a suggestion land first.
					blurTimer.current = window.setTimeout(() => {
						setOpen(false);
						if (draft.trim() !== (value ?? '')) commitDraft();
					}, 150);
				}}
				onKeyDown={onKeyDown}
			/>
			{value && (
				<button
					type="button"
					class={styles.clear}
					aria-label="Clear director filter"
					onClick={() => {
						setDraft('');
						onChange(undefined);
					}}
				>
					<Icon name="x" size={12} />
				</button>
			)}
			{showList && (
				<ul id={listId} class={styles.list} role="listbox">
					{matches.map((d, i) => (
						<li
							key={d.name}
							id={`${listId}-${i}`}
							role="option"
							aria-selected={i === active}
							class={`${styles.option} ${i === active ? styles.optionActive : ''}`}
							onMouseDown={(e) => {
								e.preventDefault();
								if (blurTimer.current) clearTimeout(blurTimer.current);
								pick(d.name);
							}}
							onMouseEnter={() => setActive(i)}
						>
							<span class={styles.name}>{d.name}</span>
							<span class={styles.count}>{d.count}</span>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
