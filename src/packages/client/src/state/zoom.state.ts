import { getUiSettingSignal, setUiSetting } from '@/hooks/useUiSetting';
import { getResolvedMode, selectedDarkId, selectedLightId } from '@/state/themes.state';

/**
 * Card zoom for movie listings (Library, Known For, Watchlist, Discover).
 *
 * There are ZOOM_LEVEL_COUNT levels. One level is the theme's own size (100%);
 * every level above or below it adds or removes `zoomStep` percent. Which level
 * is 100% comes from THEME_BASE_ZOOM_LEVEL, so a theme can later start at the
 * middle level instead.
 */

export const ZOOM_LEVEL_COUNT = 5;
export const ZOOM_MIN_LEVEL = 1;

/** Percent options for Settings → Appearance → Card Zoom Step. */
export const ZOOM_STEP_OPTIONS = [15, 20, 25] as const;
export const DEFAULT_ZOOM_STEP = 15;

/**
 * Zoom level that shows a theme at its own size (100%), by theme id.
 * `default` applies to every theme not listed.
 */
export const THEME_BASE_ZOOM_LEVEL: Record<string, number> = {
	default: 2,
};

/** Shared UI-setting signal, so `useUiSetting('zoom_step')` readers stay in sync. */
export const zoomStep = getUiSettingSignal<number>('zoom_step', DEFAULT_ZOOM_STEP);

export function setZoomStep(v: number): void {
	setUiSetting('zoom_step', v);
}

export function clampZoomLevel(level: number): number {
	return Math.max(ZOOM_MIN_LEVEL, Math.min(ZOOM_LEVEL_COUNT, Math.round(level)));
}

/** The 100% level for the active theme. */
export function baseZoomLevel(): number {
	const themeId = getResolvedMode() === 'dark' ? selectedDarkId.value : selectedLightId.value;
	return clampZoomLevel(THEME_BASE_ZOOM_LEVEL[themeId] ?? THEME_BASE_ZOOM_LEVEL.default ?? 2);
}

/** Scale factor for a level, e.g. level 3 with base 2 and step 15 → 1.15. */
export function zoomScale(level: number, base = baseZoomLevel(), step = zoomStep.value): number {
	return Math.max(0.1, 1 + ((level - base) * step) / 100);
}
