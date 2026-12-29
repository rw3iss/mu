import type { ApiScope, AuthKind } from '@mu/shared';

/**
 * `request.user` for a request authenticated with an API token (personal or
 * app) or a media token minted from one. Password sessions keep the plain JWT
 * payload (no `scopes` → full role rights).
 */
export interface ApiPrincipal {
	sub: string;
	id: string;
	role: string;
	/** Effective scopes: token scopes ∩ role (∩ app's allowed scopes). */
	scopes: ApiScope[];
	auth: Exclude<AuthKind, 'password'>;
	tokenId: string;
	appId: string | null;
	/** Set on media-token requests: the one movie the token may stream. */
	mediaMovieId?: string;
}

export function isApiPrincipal(user: unknown): user is ApiPrincipal {
	return !!user && typeof user === 'object' && typeof (user as ApiPrincipal).tokenId === 'string';
}
