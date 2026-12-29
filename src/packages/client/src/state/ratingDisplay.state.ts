import {
	DEFAULT_RATING_DISPLAY,
	normalizeRatingDisplay,
	RATING_PROVIDERS,
	type RatingDisplayPrefs,
	type RatingDisplayResponse,
	type RatingProviderId,
} from '@mu/shared';
import { computed, signal } from '@preact/signals';
import { api } from '@/services/api';

/**
 * Which rating providers show on movie cards and the movie page.
 *
 * `ratingPrefs` = the user's own toggles (Settings → General → Ratings).
 * `systemExternalRatings` = the admin's system switch; when off, no external
 * provider shows for anyone, whatever the user picked. Mu always follows only
 * the user's toggle.
 */
export const ratingPrefs = signal<RatingDisplayPrefs>({ ...DEFAULT_RATING_DISPLAY });
export const systemExternalRatings = signal(true);

/** Providers that actually render, after the system switch. */
export const shownRatings = computed<RatingDisplayPrefs>(() => {
	const prefs = ratingPrefs.value;
	const ext = systemExternalRatings.value;
	const out = { ...prefs };
	for (const p of RATING_PROVIDERS) if (p.external && !ext) out[p.id] = false;
	return out;
});

export function isRatingShown(id: RatingProviderId): boolean {
	return shownRatings.value[id];
}

let loaded = false;
let loading: Promise<void> | null = null;

export function loadRatingDisplay(force = false): Promise<void> {
	if (loaded && !force) return Promise.resolve();
	if (loading) return loading;
	loading = api
		.get<RatingDisplayResponse>('/settings/rating-display')
		.then((res) => {
			ratingPrefs.value = normalizeRatingDisplay(res?.providers);
			systemExternalRatings.value = res?.showExternalRatings !== false;
			loaded = true;
		})
		.catch(() => {
			/* keep the defaults (all on) */
		})
		.finally(() => {
			loading = null;
		});
	return loading;
}

export async function saveRatingPrefs(next: RatingDisplayPrefs): Promise<void> {
	const value = normalizeRatingDisplay(next);
	ratingPrefs.value = value;
	await api.put('/settings/rating-display', { value });
}

/** Clear on logout so the next user starts from defaults. */
export function resetRatingDisplay(): void {
	ratingPrefs.value = { ...DEFAULT_RATING_DISPLAY };
	systemExternalRatings.value = true;
	loaded = false;
	loading = null;
}
