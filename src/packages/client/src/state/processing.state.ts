import { signal } from '@preact/signals';
import { api } from '@/services/api';
import { wsService } from '@/services/websocket.service';

const PROCESSING_JOB_TYPES = new Set(['pre-transcode', 'convert-mp4']);

/** Set of movie IDs currently being processed (transcode or MP4 conversion) */
export const processingMovieIds = signal<Set<string>>(new Set());

/** Per-movie transcode progress (0-100). Only set for actively running jobs. */
export const processingProgress = signal<Map<string, number>>(new Map());

/** Check if a movie is currently processing */
export function isMovieProcessing(movieId: string): boolean {
	return processingMovieIds.value.has(movieId);
}

/** Get transcode progress for a movie (0-100 or undefined) */
export function getMovieProgress(movieId: string): number | undefined {
	return processingProgress.value.get(movieId);
}

/** Id of the latest request; an older response arriving late is ignored. */
let fetchSeq = 0;
let inFlight: Promise<void> | null = null;
let queued: Promise<void> | null = null;

async function doFetch(): Promise<void> {
	const seq = ++fetchSeq;
	try {
		const { movieIds } = await api.get<{ movieIds: string[] }>('/jobs/processing-movies');
		if (seq !== fetchSeq) return;
		const ids = new Set(movieIds);
		processingMovieIds.value = ids;
		// Drop progress for movies no longer processing (missed completion events).
		const progress = processingProgress.value;
		if ([...progress.keys()].some((id) => !ids.has(id))) {
			const next = new Map<string, number>();
			for (const [id, pct] of progress) if (ids.has(id)) next.set(id, pct);
			processingProgress.value = next;
		}
	} catch {
		// Silently fail — non-critical
	}
}

/**
 * Fetch processing movie IDs from the server. Coalesced: at most one request
 * in flight plus one queued (which then sees every change made meanwhile).
 */
export function fetchProcessingMovies(): Promise<void> {
	if (!inFlight) {
		inFlight = doFetch().finally(() => {
			inFlight = null;
		});
		return inFlight;
	}
	if (!queued) {
		queued = inFlight.then(() => {
			queued = null;
			return fetchProcessingMovies();
		});
	}
	return queued;
}

let initialized = false;

/** Initialize processing state: fetch + subscribe to WebSocket events */
export function initProcessingState(): void {
	if (initialized) return;
	initialized = true;
	const initAt = Date.now();
	void fetchProcessingMovies();

	// Subscribe to job events channel so the server broadcasts them to us
	wsService.subscribe('job');

	// Events may have been missed while the socket was down (server restart).
	// The first open right after boot is the initial connect — the fetch above
	// already covers it.
	let skipFirstOpen = true;
	wsService.on('ws:open', () => {
		const skip = skipFirstOpen && Date.now() - initAt < 10_000;
		skipFirstOpen = false;
		if (!skip) void fetchProcessingMovies();
	});

	// A queued or started job marks its movie as processing.
	const handleActive = (data: unknown) => {
		const ev = data as { type?: string; payload?: { movieId?: string } };
		if (ev.type && PROCESSING_JOB_TYPES.has(ev.type) && ev.payload?.movieId) {
			const next = new Set(processingMovieIds.value);
			next.add(ev.payload.movieId);
			processingMovieIds.value = next;
		}
	};
	wsService.on('job:queued', handleActive);
	wsService.on('job:started', handleActive);

	// Track progress per movie
	wsService.on('job:progress', (data: unknown) => {
		const ev = data as {
			type?: string;
			payload?: { movieId?: string };
			progress?: number;
		};
		if (
			ev.type &&
			PROCESSING_JOB_TYPES.has(ev.type) &&
			ev.payload?.movieId &&
			ev.progress != null
		) {
			const next = new Map(processingProgress.value);
			next.set(ev.payload.movieId, Math.round(ev.progress));
			processingProgress.value = next;
		}
	});

	// When a pre-transcode job completes or fails, remove the movieId and progress
	const handleDone = (data: unknown) => {
		const ev = data as { type?: string; payload?: { movieId?: string } };
		if (ev.type && PROCESSING_JOB_TYPES.has(ev.type) && ev.payload?.movieId) {
			const nextProgress = new Map(processingProgress.value);
			nextProgress.delete(ev.payload.movieId);
			processingProgress.value = nextProgress;
			// Re-fetch to get accurate state (there might be other jobs for the same movie)
			void fetchProcessingMovies();
		}
	};
	wsService.on('job:completed', handleDone);
	wsService.on('job:failed', handleDone);
}
