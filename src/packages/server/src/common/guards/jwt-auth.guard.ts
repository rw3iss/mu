import {
	CanActivate,
	ExecutionContext,
	ForbiddenException,
	Injectable,
	UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { ConfigService } from '../../config/config.service.js';
import { DatabaseService } from '../../database/database.service.js';
import { users } from '../../database/schema/index.js';
import {
	ALLOWED_SHARE_ROUTE_PREFIXES,
	extractShareTokenFromRequest,
	SHARE_BLOCKED_ROUTE_PREFIXES,
	SHARE_UNSCOPED_ROUTE_PREFIXES,
} from '../../share-links/share-token.constants.js';
import {
	ALLOWED_MEDIA_ROUTE_PREFIXES,
	type ApiPrincipal,
	ApiTokenVerifier,
	isApiTokenSecret,
	isMediaTokenPayload,
	MovieScopeResolver,
} from '../api-access/index.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { AuthCacheService } from '../permissions/auth-cache.service.js';
import { ShareTokenVerifier } from '../share-token.verifier.js';

/** Synthetic user id attached to share-token requests */
export const SHARE_USER_SENTINEL = '__share__';

@Injectable()
export class JwtAuthGuard implements CanActivate {
	/**
	 * Cached "has the system been set up?" flag. Bootstrap-checked, then
	 * flipped to true permanently the first time we observe a user row.
	 * Once true, the localhost setup-bypass is disabled — even on
	 * localhost, a valid JWT is required.
	 */
	private setupComplete: boolean | null = null;

	constructor(
		private reflector: Reflector,
		private config: ConfigService,
		private database: DatabaseService,
		private shareVerifier: ShareTokenVerifier,
		private authCache: AuthCacheService,
		private apiTokens: ApiTokenVerifier,
		private movieScope: MovieScopeResolver,
	) {}

	async canActivate(context: ExecutionContext): Promise<boolean> {
		const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
			context.getHandler(),
			context.getClass(),
		]);
		if (isPublic) return true;

		const request = context.switchToHttp().getRequest();

		// 1. Share-token path — evaluated FIRST so localhost setup-bypass
		//    cannot silently promote a share viewer into an admin.
		const shareToken = extractShareTokenFromRequest(request);
		if (shareToken) {
			const payload = this.shareVerifier.verify(shareToken, request.server);
			if (!payload) {
				throw new UnauthorizedException('Invalid or expired share token');
			}

			if (
				!this.movieScope.pathAllowed(request, ALLOWED_SHARE_ROUTE_PREFIXES) ||
				this.movieScope.pathAllowed(request, SHARE_BLOCKED_ROUTE_PREFIXES)
			) {
				throw new ForbiddenException('Share token not allowed for this endpoint');
			}
			// Only the shared movie: its details, comments and stream routes.
			if (
				!this.movieScope.pathAllowed(request, SHARE_UNSCOPED_ROUTE_PREFIXES) &&
				!this.movieScope.addressesMovie(request, payload.movieId)
			) {
				throw new ForbiddenException('Share token scope mismatch');
			}

			request.user = {
				sub: SHARE_USER_SENTINEL,
				id: SHARE_USER_SENTINEL,
				role: 'share',
				shareMovieId: payload.movieId,
			};
			request.shareToken = payload;
			return true;
		}

		// 2. API tokens (mu_pat_… / mu_app_…) in the Authorization header:
		//    opaque secrets resolved by hash to a scoped principal.
		const rawToken = this.extractRawToken(request);
		if (isApiTokenSecret(rawToken)) {
			const principal = this.apiTokens.resolveSecret(rawToken);
			if (!principal)
				throw new UnauthorizedException('Invalid, expired or revoked API token');
			request.user = principal;
			this.apiTokens.touch(principal.tokenId, request.ip);
			return true;
		}

		// 3. JWT (session or media token) via Authorization header / cookie.
		//    We hit the AuthCache first; on miss, verify and cache.
		if (rawToken) {
			const cached = this.authCache.getToken(rawToken);
			if (cached) {
				request.user = cached;
				this.applyJwtPolicy(request);
				return true;
			}
		}
		try {
			await request.jwtVerify();
			if (rawToken && request.user) {
				this.authCache.setToken(rawToken, request.user);
			}
			this.applyJwtPolicy(request);
			return true;
		} catch (err) {
			// Policy rejections (disabled account, media-token scope) are hard —
			// don't fall through to the other token paths.
			if (err instanceof UnauthorizedException || err instanceof ForbiddenException)
				throw err;
			// JWT verify failed — try query token next
		}

		// 3b. Query-string token (HLS.js, native HLS, subtitle tracks, media tokens).
		const queryToken = (request.query as Record<string, string>)?.token;
		if (queryToken) {
			// Long-lived API tokens never go in URLs (they end up in logs);
			// stream start gives token callers a short-lived media token instead.
			if (isApiTokenSecret(queryToken)) {
				throw new UnauthorizedException(
					'API tokens must be sent in the Authorization header, not the URL',
				);
			}
			try {
				const decoded = request.server.jwt.verify(queryToken);
				request.user = decoded;
				this.authCache.setToken(queryToken, decoded);
				this.applyJwtPolicy(request);
				return true;
			} catch (err) {
				if (err instanceof UnauthorizedException || err instanceof ForbiddenException)
					throw err;
				// Fall through to setup-bypass
			}
		}

		// 4. Setup bypass: when *zero* users exist, localhost is allowed in
		//    as a synthetic admin so the /auth/setup flow can run. Once a
		//    real user exists, this branch is permanently disabled.
		if (this.config.get<boolean>('auth.localBypass', true) && this.isLoopback(request)) {
			if (!this.isSetupComplete()) {
				request.user = { sub: '__setup__', role: 'admin' };
				return true;
			}
		}

		throw new UnauthorizedException('Invalid or expired token');
	}

	/**
	 * Post-verify policy for JWTs. A media token becomes the API principal it
	 * was minted from (current role, `stream` only), limited to its movie's
	 * stream routes; a share JWT is only valid via the share channel; a user
	 * session is checked for an admin-disabled account.
	 */
	private applyJwtPolicy(request: any): void {
		const payload = request.user;
		if (isMediaTokenPayload(payload)) {
			const base = this.apiTokens.resolveId(payload.tid);
			if (!base || base.sub !== payload.sub || !base.scopes.includes('stream')) {
				throw new UnauthorizedException('Media token is no longer valid');
			}
			if (!this.movieScope.pathAllowed(request, ALLOWED_MEDIA_ROUTE_PREFIXES)) {
				throw new ForbiddenException('Media token not allowed for this endpoint');
			}
			if (!this.movieScope.movieMatches(request, payload.movieId)) {
				throw new ForbiddenException('Media token scope mismatch');
			}
			const principal: ApiPrincipal = {
				...base,
				scopes: ['stream'],
				mediaMovieId: payload.movieId,
			};
			request.user = principal;
			return;
		}
		if (payload?.type === 'share') {
			throw new UnauthorizedException('Share tokens must be sent as a share token');
		}
		this.assertNotDisabled(request);
	}

	/**
	 * Reject requests from an admin-disabled account. The user id comes from the
	 * resolved JWT payload (`sub`); share/setup synthetic identities are exempt.
	 * Uses the 5-min auth cache, so disabling takes effect once the token cache
	 * is cleared (ProfileService.setUserDisabled invalidates both caches).
	 */
	private assertNotDisabled(request: any): void {
		const userId: string | undefined = request.user?.sub ?? request.user?.id;
		if (!userId || userId === SHARE_USER_SENTINEL || userId === '__setup__') return;
		const cached = this.authCache.getUser(userId);
		if (cached?.disabled) {
			throw new UnauthorizedException('Account disabled');
		}
	}

	private extractRawToken(request: any): string | null {
		const auth = request.headers?.authorization;
		if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
			return auth.slice(7).trim() || null;
		}
		const cookieHeader = request.headers?.cookie;
		if (typeof cookieHeader === 'string') {
			const match = cookieHeader.match(/(?:^|;\s*)mu_access_token=([^;]+)/);
			if (match?.[1]) return decodeURIComponent(match[1]);
		}
		return null;
	}

	private isLoopback(request: any): boolean {
		const ip = request.ip ?? request.socket?.remoteAddress;
		return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
	}

	private isSetupComplete(): boolean {
		if (this.setupComplete === true) return true;
		const any = this.database.db.select({ id: users.id }).from(users).limit(1).get();
		if (any) {
			this.setupComplete = true;
			return true;
		}
		this.setupComplete = false;
		return false;
	}

	/** Called by AuthService.setup() once the first user exists. */
	markSetupComplete(): void {
		this.setupComplete = true;
	}
}
