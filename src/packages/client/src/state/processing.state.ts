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

/** Fetch processing movie IDs from the server */
export async function fetchProcessingMovies(): Promise<void> {
	try {
		const { movieIds } = await api.get<{ movieIds: string[] }>('/jobs/processing-movies');
		processingMovieIds.value = new Set(movieIds);
	} catch {
		// Silently fail — non-critical
	}
}

/** Initialize processing state: fetch + subscribe to WebSocket events */
export function initProcessingState(): void {
	fetchProcessingMovies();

	// Subscribe to job events channel so the server broadcasts them to us
	wsService.subscribe('job');

	// Events may have been missed while the socket was down (server restart).
	wsService.on('ws:open', () => fetchProcessingMovies());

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
			fetchProcessingMovies();
		}
	};
	wsService.on('job:completed', handleDone);
	wsService.on('job:failed', handleDone);
}
