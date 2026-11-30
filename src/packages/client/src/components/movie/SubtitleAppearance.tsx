import { useEffect, useState } from 'preact/hooks';
import { getUiSetting, useUiSetting } from '@/hooks/useUiSetting';
import styles from './SubtitleAppearance.module.scss';

export interface SubtitleSettings {
	fontSize: number;
	/** Line height multiplier (e.g. 1.4 = 140%). Adjustable in 0.05 increments. */
	lineSpacing: number;
	fontColor: string;
	backgroundColor: string;
	backgroundOpacity: number;
	textOpacity: number;
	shadowColor: string;
	verticalOffset: number;
	timingOffsetMs: number;
}

export const DEFAULT_SUBTITLE_SETTINGS: SubtitleSettings = {
	fontSize: 100,
	lineSpacing: 1.0,
	fontColor: '#ffffff',
	backgroundColor: '#000000',
	backgroundOpacity: 0.6,
	textOpacity: 1,
	shadowColor: '#000000',
	verticalOffset: 0,
	timingOffsetMs: 0,
};

export function useSubtitleSettings(): [SubtitleSettings, (s: SubtitleSettings) => void] {
	return useUiSetting<SubtitleSettings>('subtitle_appearance', DEFAULT_SUBTITLE_SETTINGS);
}

interface SubtitleAppearanceProps {
	/** Compact mode for player panel (no section titles, tighter spacing) */
	compact?: boolean;
}

export function SubtitleAppearance({ compact }: SubtitleAppearanceProps) {
	const [settings, setSettings] = useSubtitleSettings();

	const update = <K extends keyof SubtitleSettings>(key: K, value: SubtitleSettings[K]) => {
		// Read the live signal so rapid clicks (e.g. +100, +100) merge
		// against the freshest state instead of the render-captured
		// snapshot — otherwise the second click overwrites the first.
		const fresh = getUiSetting('subtitle_appearance', DEFAULT_SUBTITLE_SETTINGS);
		const next = { ...fresh, [key]: value };
		if (key === 'fontSize') {
			next.lineSpacing = DEFAULT_SUBTITLE_SETTINGS.lineSpacing;
		}
		setSettings(next);
	};

	const reset = () => setSettings({ ...DEFAULT_SUBTITLE_SETTINGS });

	const wrapClass = compact ? `${styles.wrap} ${styles.compact}` : styles.wrap;

	return (
		<div class={wrapClass}>
			{/* Font Size */}
			<div class={styles.row}>
				<span class={styles.label}>Font Size</span>
				<div class={styles.control}>
					<input
						type="range"
						class={styles.slider}
						min={25}
						max={200}
						step={5}
						value={settings.fontSize}
						onInput={(e) =>
							update('fontSize', parseInt((e.target as HTMLInputElement).value, 10))
						}
						onDblClick={() => update('fontSize', 100)}
					/>
					<span class={styles.value}>{settings.fontSize}%</span>
				</div>
			</div>

			{/* Line Height */}
			<div class={styles.row}>
				<span class={styles.label}>Line Spacing</span>
				<div class={styles.control}>
					<input
						type="range"
						class={styles.slider}
						min={1.0}
						max={2.5}
						step={0.05}
						value={settings.lineSpacing}
						onInput={(e) =>
							setSettings({
								...settings,
								lineSpacing: parseFloat((e.target as HTMLInputElement).value),
							})
						}
						onDblClick={() => setSettings({ ...settings, lineSpacing: 1.0 })}
					/>
					<span class={styles.value}>{(settings.lineSpacing ?? 1.0).toFixed(2)}x</span>
				</div>
			</div>

			{/* Font Color */}
			<div class={styles.row}>
				<span class={styles.label}>Font Color</span>
				<div class={styles.control}>
					<input
						type="color"
						class={styles.colorPicker}
						value={settings.fontColor}
						onInput={(e) => update('fontColor', (e.target as HTMLInputElement).value)}
					/>
					<span class={styles.value}>{settings.fontColor}</span>
				</div>
			</div>

			{/* Text Opacity */}
			<div class={styles.row}>
				<span class={styles.label}>Text Opacity</span>
				<div class={styles.control}>
					<input
						type="range"
						class={styles.slider}
						min={0}
						max={1}
						step={0.05}
						value={settings.textOpacity}
						onInput={(e) =>
							update('textOpacity', parseFloat((e.target as HTMLInputElement).value))
						}
					/>
					<span class={styles.value}>{Math.round(settings.textOpacity * 100)}%</span>
				</div>
			</div>

			{/* Shadow Color */}
			<div class={styles.row}>
				<span class={styles.label}>Shadow Color</span>
				<div class={styles.control}>
					<input
						type="color"
						class={styles.colorPicker}
						value={settings.shadowColor}
						onInput={(e) => update('shadowColor', (e.target as HTMLInputElement).value)}
					/>
					<span class={styles.value}>{settings.shadowColor}</span>
				</div>
			</div>

			{/* Background Color */}
			<div class={styles.row}>
				<span class={styles.label}>Background</span>
				<div class={styles.control}>
					<input
						type="color"
						class={styles.colorPicker}
						value={settings.backgroundColor}
						onInput={(e) =>
							update('backgroundColor', (e.target as HTMLInputElement).value)
						}
					/>
					<span class={styles.value}>{settings.backgroundColor}</span>
				</div>
			</div>

			{/* Background Opacity */}
			<div class={styles.row}>
				<span class={styles.label}>BG Opacity</span>
				<div class={styles.control}>
					<input
						type="range"
						class={styles.slider}
						min={0}
						max={1}
						step={0.05}
						value={settings.backgroundOpacity}
						onInput={(e) =>
							update(
								'backgroundOpacity',
								parseFloat((e.target as HTMLInputElement).value),
							)
						}
					/>
					<span class={styles.value}>
						{Math.round(settings.backgroundOpacity * 100)}%
					</span>
				</div>
			</div>

			{/* Vertical Offset */}
			<div class={styles.row}>
				<span class={styles.label}>Vertical Offset</span>
				<div class={styles.control}>
					<input
						type="number"
						class={styles.numberInput}
						value={settings.verticalOffset}
						onChange={(e) => {
							const val = parseInt((e.target as HTMLInputElement).value, 10);
							if (!Number.isNaN(val)) update('verticalOffset', val);
						}}
					/>
					<span class={styles.unit}>px</span>
					<button
						class={styles.offsetBtn}
						onClick={() => update('verticalOffset', (settings.verticalOffset || 0) - 5)}
					>
						-5
					</button>
					<button
						class={styles.offsetBtn}
						onClick={() => update('verticalOffset', (settings.verticalOffset || 0) + 5)}
					>
						+5
					</button>
					<button
						class={styles.offsetBtn}
						onClick={() => update('verticalOffset', 0)}
						title="Reset vertical offset"
					>
						<svg
							width="12"
							height="12"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
						>
							<polyline points="1 4 1 10 7 10" />
							<path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
						</svg>
					</button>
				</div>
			</div>

			{/* Timing Offset */}
			<div class={styles.row}>
				<span class={styles.label}>Timing Offset</span>
				<div class={styles.control}>
					<TimingOffsetInput
						value={settings.timingOffsetMs}
						onCommit={(v) => update('timingOffsetMs', v)}
					/>
					<span class={styles.unit}>ms</span>
					<button
						class={styles.offsetBtn}
						onClick={() => {
							const cur =
								getUiSetting('subtitle_appearance', DEFAULT_SUBTITLE_SETTINGS)
									.timingOffsetMs || 0;
							update('timingOffsetMs', cur - 100);
						}}
					>
						-100
					</button>
					<button
						class={styles.offsetBtn}
						onClick={() => {
							const cur =
								getUiSetting('subtitle_appearance', DEFAULT_SUBTITLE_SETTINGS)
									.timingOffsetMs || 0;
							update('timingOffsetMs', cur + 100);
						}}
					>
						+100
					</button>
					<button
						class={styles.offsetBtn}
						onClick={() => update('timingOffsetMs', 0)}
						title="Reset timing offset"
					>
						<svg
							width="12"
							height="12"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
						>
							<polyline points="1 4 1 10 7 10" />
							<path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
						</svg>
					</button>
				</div>
			</div>

			{/* Reset */}
			<button class={styles.resetBtn} onClick={reset}>
				Reset Defaults
			</button>
		</div>
	);
}

/**
 * Offset field that accepts "+2000" / "-2000" / "2000" and applies each valid
 * value as it is typed. A number input rejected a leading "+" (its value
 * becomes empty), and only applied the value on Enter or blur.
 */
function TimingOffsetInput({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
	const [draft, setDraft] = useState(String(value));
	// Follow outside changes (nudge buttons, reset) unless the draft already means the same value.
	useEffect(() => {
		if (parseOffset(draft) !== value) setDraft(String(value));
	}, [value]);
	return (
		<input
			type="text"
			inputMode="numeric"
			class={`${styles.numberInput} ${styles.timingInput}`}
			value={draft}
			title="Positive = subtitles later, negative = earlier"
			onInput={(e) => {
				const text = (e.target as HTMLInputElement).value;
				setDraft(text);
				const v = parseOffset(text);
				if (v != null && v !== value) onCommit(v);
			}}
			onBlur={() => setDraft(String(value))}
		/>
	);
}

function parseOffset(text: string): number | null {
	const m = /^\s*([+-]?)\s*(\d+)\s*$/.exec(text);
	if (!m) return null;
	const n = parseInt(m[2]!, 10);
	return m[1] === '-' ? -n : n;
}
