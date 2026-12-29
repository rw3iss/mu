import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { movieFiles, streamSessions } from '../../database/schema/index.js';
import { extractRouteIdsFromRequest } from '../../share-links/share-token.constants.js';
import { SessionRegistryService } from '../session-registry.service.js';

/**
 * Shared check for movie-scoped credentials — public share links and
 * user media tokens: the request path must be under one of the allowed
 * prefixes, and whatever movie the route addresses (movie id, stream
 * session or file) must be the token's movie.
 */
@Injectable()
export class MovieScopeResolver {
	constructor(
		private readonly database: DatabaseService,
		private readonly sessionRegistry: SessionRegistryService,
	) {}

	pathAllowed(request: any, prefixes: readonly string[]): boolean {
		const url = (request.url || '') as string;
		const path = url.split('?')[0] ?? url;
		return prefixes.some((p) => path.startsWith(p));
	}

	/** True when the route addresses no movie, or exactly `movieId`. */
	movieMatches(request: any, movieId: string): boolean {
		const resolved = this.resolveMovieId(extractRouteIdsFromRequest(request));
		return !resolved || resolved === movieId;
	}

	/** True only when the route addresses exactly `movieId` (no movie = false). */
	addressesMovie(request: any, movieId: string): boolean {
		return this.resolveMovieId(extractRouteIdsFromRequest(request)) === movieId;
	}

	/** Movie the route addresses; `'__unresolvable__'` when an id is unknown. */
	resolveMovieId(ids: {
		movieId?: string;
		sessionId?: string;
		fileId?: string;
	}): string | undefined {
		if (ids.movieId) return ids.movieId;
		if (ids.sessionId) {
			const registered = this.sessionRegistry.get(ids.sessionId);
			if (registered) return registered.movieId;
			const session = this.database.db
				.select({ movieId: streamSessions.movieId })
				.from(streamSessions)
				.where(eq(streamSessions.id, ids.sessionId))
				.get();
			return session?.movieId ?? '__unresolvable__';
		}
		if (ids.fileId) {
			const file = this.database.db
				.select({ movieId: movieFiles.movieId })
				.from(movieFiles)
				.where(eq(movieFiles.id, ids.fileId))
				.get();
			return file?.movieId ?? '__unresolvable__';
		}
		return undefined;
	}
}
