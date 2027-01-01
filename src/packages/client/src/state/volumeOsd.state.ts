import { signal } from '@preact/signals';
import { getUiSettingSignal, setUiSetting } from '@/hooks/useUiSetting';
import { setVolume, volume } from './player.state';

/** Volume change per wheel notch / arrow key, in percent (Settings → Playback). */
export const VOLUME_STEP_OPTIONS = [1, 2, 5, 10] as const;
export const DEFAULT_VOLUME_STEP = 5;
const STEP_KEY = 'volume_scroll_step';

export const volumeStep = getUiSettingSignal<number>(STEP_KEY, DEFAULT_VOLUME_STEP);
export function setVolumeStep(percent: number): void {
	setUiSetting(STEP_KEY, percent);
}

/** Bumped on every wheel/keyboard volume change; the OSD shows while it's fresh. */
export const volumeOsdTick = signal(0);

/** Change the volume by `steps` × the configured step and flash the OSD. */
export function nudgeVolume(steps: number): void {
	if (steps === 0) return;
	const step = (Number(volumeStep.value) || DEFAULT_VOLUME_STEP) / 100;
	// Snap to the step grid so 5% steps land on 45/50/55 rather than 47/52.
	const next = Math.round((volume.value + steps * step) / step) * step;
	setVolume(next);
	volumeOsdTick.value++;
}

/**
 * Wheel delta → volume steps. One mouse notch (~100px, or 3 lines) is one
 * step; trackpad deltas accumulate until they reach a notch, so a swipe
 * doesn't jump the volume by many steps.
 */
let wheelAccum = 0;
export function wheelToVolumeSteps(e: WheelEvent): number {
	const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
	wheelAccum += -e.deltaY * unit;
	const steps = Math.trunc(wheelAccum / 100);
	if (steps !== 0) wheelAccum -= steps * 100;
	// A mouse notch below 100px (some drivers) still counts as one step.
	if (steps === 0 && Math.abs(e.deltaY * unit) >= 50) {
		wheelAccum = 0;
		return e.deltaY > 0 ? -1 : 1;
	}
	return steps;
}
