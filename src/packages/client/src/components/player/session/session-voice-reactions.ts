import { effect } from '@preact/signals';
import { activeKind, globalMovieId } from '@/state/globalPlayer.state';
import { currentSession, duckMultiplier, SUBTITLE_OFF, subtitleTrack } from '@/state/player.state';
import {
	activeSession,
	allVoicesMuted,
	autoSubtitlesOnTalk,
	duckMovieEnabled,
	othersSpeaking,
} from '@/state/shared-session.state';

/**
 * Reactions to other members talking in a shared session:
 *
 * - **Ducking** (`duckMovieEnabled`): the movie drops to {@link DUCK_LEVEL} of
 *   the user's volume over {@link DUCK_DOWN_MS} while anyone else talks, and
 *   comes back over {@link DUCK_UP_MS} after a {@link DUCK_HOLD_MS} hold (so
 *   pauses between words don't pump). Applied via `duckMultiplier`, which the
 *   video engine multiplies into the element / master gain — the saved volume
 *   is never changed.
 * - **Auto-subtitles** (`autoSubtitlesOnTalk`): if subtitles are off, show the
 *   last chosen track (else the saved / default / first one) while someone
 *   talks, and hide them {@link SUBS_HOLD_MS} after talking stops — unless the
 *   user picked a track themselves in the meantime. The temporary choice is
 *   not saved.
 *
 * {@link startSessionVoiceReactions} returns a disposer; SessionOverlays
 * mounts it for the player's lifetime.
 */

const DUCK_LEVEL = 0.35;
const DUCK_DOWN_MS = 200;
const DUCK_UP_MS = 400;
const DUCK_HOLD_MS = 600;
const SUBS_HOLD_MS = 1500;

export function startSessionVoiceReactions(): () => void {
	// ── Ducking ──
	let rampRaf = 0;
	let holdTimer: ReturnType<typeof setTimeout> | null = null;

	const rampTo = (target: number, ms: number) => {
		cancelAnimationFrame(rampRaf);
		// peek: rampTo runs inside an effect and must not subscribe to its own output.
		const from = duckMultiplier.peek();
		if (from === target) return;
		const start = performance.now();
		const step = (now: number) => {
			const t = Math.min(1, (now - start) / ms);
			duckMultiplier.value = from + (target - from) * t;
			if (t < 1) rampRaf = requestAnimationFrame(step);
		};
		rampRaf = requestAnimationFrame(step);
	};

	const disposeDuck = effect(() => {
		const shouldDuck =
			!!activeSession.value &&
			duckMovieEnabled.value &&
			!allVoicesMuted.value &&
			othersSpeaking.value;
		if (shouldDuck) {
			if (holdTimer) {
				clearTimeout(holdTimer);
				holdTimer = null;
			}
			rampTo(DUCK_LEVEL, DUCK_DOWN_MS);
		} else if (duckMultiplier.peek() < 1 && !holdTimer) {
			// Leaving the session / turning ducking off restores at once.
			const hold = activeSession.value && duckMovieEnabled.value ? DUCK_HOLD_MS : 0;
			holdTimer = setTimeout(() => {
				holdTimer = null;
				rampTo(1, DUCK_UP_MS);
			}, hold);
		}
	});

	// ── Auto-subtitles ──
	/** Track id we turned on (null = we didn't). */
	let autoTrackId: string | null = null;
	let subsTimer: ReturnType<typeof setTimeout> | null = null;
	/** The user's most recent non-off choice this page session. */
	let lastChosen: string | null = subtitleTrack.value;

	const disposeTrackWatch = effect(() => {
		const id = subtitleTrack.value;
		if (id && id !== autoTrackId) lastChosen = id;
		// The user changed the track while ours was showing → it's theirs now.
		if (autoTrackId && id !== autoTrackId) autoTrackId = null;
	});

	const pickTrack = (): string | null => {
		const tracks = currentSession.value?.subtitles ?? [];
		if (tracks.length === 0) return null;
		const has = (id: string | null | undefined) => !!id && tracks.some((t) => t.id === id);
		if (has(lastChosen)) return lastChosen;
		const movieId = globalMovieId.value;
		if (movieId) {
			try {
				const saved = localStorage.getItem(`mu_subtitle_${movieId}`);
				if (saved && saved !== SUBTITLE_OFF && has(saved)) return saved;
			} catch {
				/* ignore */
			}
		}
		return (tracks.find((t) => t.default) ?? tracks[0])?.id ?? null;
	};

	const disposeSubs = effect(() => {
		const talking =
			!!activeSession.value &&
			autoSubtitlesOnTalk.value &&
			activeKind.value === 'video' &&
			othersSpeaking.value;
		if (talking) {
			if (subsTimer) {
				clearTimeout(subsTimer);
				subsTimer = null;
			}
			// Only when subtitles are off — never override the user's choice.
			if (!autoTrackId && subtitleTrack.peek() === null) {
				const id = pickTrack();
				if (id) {
					autoTrackId = id;
					subtitleTrack.value = id;
				}
			}
		} else if (autoTrackId && !subsTimer) {
			subsTimer = setTimeout(() => {
				subsTimer = null;
				if (autoTrackId && subtitleTrack.peek() === autoTrackId) subtitleTrack.value = null;
				autoTrackId = null;
			}, SUBS_HOLD_MS);
		}
	});

	return () => {
		disposeDuck();
		disposeTrackWatch();
		disposeSubs();
		cancelAnimationFrame(rampRaf);
		if (holdTimer) clearTimeout(holdTimer);
		if (subsTimer) clearTimeout(subsTimer);
		duckMultiplier.value = 1;
		if (autoTrackId && subtitleTrack.peek() === autoTrackId) subtitleTrack.value = null;
	};
}
