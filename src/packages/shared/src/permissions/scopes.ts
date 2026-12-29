import type { Action, GrantedRole } from './actions.js';
import { roleCan } from './actions.js';

/**
 * API-token scopes. A token's effective rights are its user's CURRENT role
 * actions ∩ the token's scopes (password sessions have no scopes = full role).
 */
export type ApiScope =
	| 'library:read'
	| 'stream'
	| 'user:read'
	| 'user:write'
	| 'media:write'
	| 'admin';

export interface ApiScopeInfo {
	id: ApiScope;
	label: string;
	description: string;
	/** Lowest role that can hold the scope. */
	minRole: Exclude<GrantedRole, 'share'>;
	/** Third-party apps may never be granted this scope (personal tokens only). */
	personalOnly?: boolean;
}

export const API_SCOPES: readonly ApiScopeInfo[] = [
	{
		id: 'library:read',
		label: 'Browse library',
		description: 'List, search and read movies, music, people and artwork',
		minRole: 'viewer',
	},
	{
		id: 'stream',
		label: 'Play media',
		description: 'Start playback sessions and stream movies, music and subtitles',
		minRole: 'viewer',
	},
	{
		id: 'user:read',
		label: 'Read your data',
		description: 'Your history, watchlist, favorites, ratings, playlists and profile',
		minRole: 'viewer',
	},
	{
		id: 'user:write',
		label: 'Change your data',
		description:
			'Rate, comment, edit playlists, watchlist, favorites, profile and settings; report progress',
		minRole: 'viewer',
	},
	{
		id: 'media:write',
		label: 'Manage media',
		description: 'Edit metadata, upload and delete movies and music',
		minRole: 'contributor',
	},
	{
		id: 'admin',
		label: 'Administer server',
		description: 'Admin endpoints (users, settings, jobs). Personal tokens only',
		minRole: 'admin',
		personalOnly: true,
	},
];

export const API_SCOPE_IDS: readonly ApiScope[] = API_SCOPES.map((s) => s.id);

export const SCOPE_PRESETS: readonly { id: string; label: string; scopes: ApiScope[] }[] = [
	{ id: 'watch', label: 'Watch', scopes: ['library:read', 'stream', 'user:read'] },
	{
		id: 'interact',
		label: 'Watch & interact',
		scopes: ['library:read', 'stream', 'user:read', 'user:write'],
	},
	{
		id: 'manage',
		label: 'Manage media',
		scopes: ['library:read', 'stream', 'user:read', 'user:write', 'media:write'],
	},
	{ id: 'full', label: 'Full', scopes: [...API_SCOPE_IDS] },
];

const ROLE_RANK: Record<string, number> = { viewer: 1, contributor: 2, admin: 3 };

/** Scopes the role may hold (drops ones above it, and `personalOnly` for apps). */
export function scopesForRole(role: string | undefined, opts: { app?: boolean } = {}): ApiScope[] {
	const rank = ROLE_RANK[role ?? ''] ?? 0;
	return API_SCOPES.filter(
		(s) => rank >= (ROLE_RANK[s.minRole] ?? 99) && !(opts.app && s.personalOnly),
	).map((s) => s.id);
}

/** Keep only known scope ids, de-duplicated, in canonical order. */
export function normalizeScopes(raw: unknown): ApiScope[] {
	const set = new Set(Array.isArray(raw) ? raw.filter((s) => typeof s === 'string') : []);
	return API_SCOPE_IDS.filter((s) => set.has(s));
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The scope a request needs, from the route's action (or admin role), the
 * HTTP method and an explicit `@ApiScope` override.
 */
export function requiredScope(input: {
	action?: Action;
	adminRole?: boolean;
	method: string;
	override?: ApiScope;
}): ApiScope {
	const read = READ_METHODS.has(input.method.toUpperCase());
	const a = input.action;
	// Admin and media-editing rights can't be narrowed by an override.
	if (input.adminRole) return 'admin';
	if (a && (a.startsWith('admin:') || a === 'edit:app-settings' || a === 'view:app-settings'))
		return 'admin';
	if (
		a &&
		(a === 'edit:movie' || a === 'edit:media' || a.startsWith('delete:') || a === 'edit:lyrics')
	)
		return 'media:write';
	if (input.override) return input.override;
	if (a === 'view:own-data' || a === 'edit:own-settings')
		return read ? 'user:read' : 'user:write';
	// view:library / view:public / view:shared-movie / undecorated
	return read ? 'library:read' : 'user:write';
}

/** True when the role allows the action AND (no scopes, or the scope is held). */
export function tokenCan(
	role: string | undefined,
	scopes: readonly ApiScope[] | null | undefined,
	action: Action,
	scope: ApiScope,
): boolean {
	if (!roleCan(role, action)) return false;
	return !scopes || scopes.includes(scope);
}
