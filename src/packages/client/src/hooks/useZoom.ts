import { useUiSetting } from '@/hooks/useUiSetting';
import {
	baseZoomLevel,
	clampZoomLevel,
	ZOOM_LEVEL_COUNT,
	ZOOM_MIN_LEVEL,
	zoomScale,
	zoomStep,
} from '@/state/zoom.state';

export interface ZoomState {
	level: number;
	/** The 100% level for the active theme. */
	base: number;
	min: number;
	max: number;
	/** Scale factor (1 = theme size). */
	scale: number;
	setLevel: (level: number) => void;
}

/**
 * Per-page card zoom, stored as UI setting `zoom.<pageKey>`. Nothing is stored
 * until the user zooms, so an unzoomed page follows the theme's base level.
 */
export function useZoom(pageKey: string): ZoomState {
	const [stored, setStored] = useUiSetting<number | null>(`zoom.${pageKey}`, null);
	const base = baseZoomLevel();
	const level = clampZoomLevel(stored ?? base);
	return {
		level,
		base,
		min: ZOOM_MIN_LEVEL,
		max: ZOOM_LEVEL_COUNT,
		scale: zoomScale(level, base, zoomStep.value),
		setLevel: (next) => setStored(clampZoomLevel(next)),
	};
}
