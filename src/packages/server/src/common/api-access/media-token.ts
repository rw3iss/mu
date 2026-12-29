import { Injectable } from '@nestjs/common';
import type { ApiPrincipal } from './api-principal.js';

/**
 * Media tokens: short-lived JWTs that let a player fetch ONE movie's stream
 * URLs (manifest, segments, direct file, subtitles) without headers — minted
 * by `GET /stream/:movieId/start` for API-token callers, so the long-lived API
 * token never appears in a URL. Same model as share tokens (signed with the
 * app JWT secret, movie-scoped, route-prefix-limited — see
 * MovieScopeResolver), but bound to a user + their API token: revoking the
 * token kills its media tokens, and rights follow the user's current role.
 */
export const MEDIA_TOKEN_TYPE = 'media';
export const MEDIA_TOKEN_TTL = '6h';
export const ALLOWED_MEDIA_ROUTE_PREFIXES = ['/api/v1/stream'] as const;

export interface MediaTokenPayload {
	type: typeof MEDIA_TOKEN_TYPE;
	/** API token id this media token derives from. */
	tid: string;
	sub: string;
	movieId: string;
	iat?: number;
	exp?: number;
}

export function isMediaTokenPayload(p: unknown): p is MediaTokenPayload {
	const v = p as MediaTokenPayload | null;
	return !!v && v.type === MEDIA_TOKEN_TYPE && typeof v.tid === 'string' && !!v.movieId;
}

/** Append (or replace) a `token` query param on a relative or absolute URL. */
export function withTokenParam(url: string, token: string): string {
	const [base, hash] = url.split('#') as [string, string | undefined];
	const cleaned = base.replace(/([?&])token=[^&]*(&|$)/, (_, a: string, b: string) =>
		b ? a : '',
	);
	const sep = cleaned.includes('?')
		? cleaned.endsWith('?') || cleaned.endsWith('&')
			? ''
			: '&'
		: '?';
	return `${cleaned}${sep}token=${encodeURIComponent(token)}${hash ? `#${hash}` : ''}`;
}

@Injectable()
export class MediaTokenIssuer {
	sign(fastify: any, principal: ApiPrincipal, movieId: string): string {
		const payload: MediaTokenPayload = {
			type: MEDIA_TOKEN_TYPE,
			tid: principal.tokenId,
			sub: principal.sub,
			movieId,
		};
		return fastify.jwt.sign(payload, { expiresIn: MEDIA_TOKEN_TTL });
	}
}

/**
 * Rewrite an HLS manifest so every URI (segment lines and `URI="…"`
 * attributes) carries the request's URL credential — `token` (session JWT
 * or media token) or `shareToken`. No-op when the request had neither.
 */
export function propagateUrlCredential(
	manifest: string,
	query: Record<string, unknown> | undefined,
): string {
	const token = typeof query?.token === 'string' ? query.token : null;
	const share = typeof query?.shareToken === 'string' ? query.shareToken : null;
	if (!token && !share) return manifest;
	const param = token
		? `token=${encodeURIComponent(token)}`
		: `shareToken=${encodeURIComponent(share!)}`;
	const name = token ? 'token=' : 'shareToken=';
	const add = (uri: string) => {
		if (uri.includes(name) || /^data:/i.test(uri)) return uri;
		return `${uri}${uri.includes('?') ? '&' : '?'}${param}`;
	};
	return manifest
		.split('\n')
		.map((line) => {
			const t = line.trim();
			if (!t) return line;
			if (t.startsWith('#'))
				return line.replace(/URI="([^"]+)"/g, (_, u: string) => `URI="${add(u)}"`);
			return add(t);
		})
		.join('\n');
}
