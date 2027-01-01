import { type ApiScope, normalizeScopes } from '@mu/shared';

/** Parse a stored scopes JSON column into known scopes ([] on null / bad JSON). */
export function parseScopes(raw: string | null | undefined): ApiScope[] {
	if (!raw) return [];
	try {
		return normalizeScopes(JSON.parse(raw));
	} catch {
		return [];
	}
}
