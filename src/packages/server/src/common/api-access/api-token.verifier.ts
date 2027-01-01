import { createHash, randomBytes } from 'node:crypto';
import {
	APP_TOKEN_PREFIX,
	type ApiScope,
	DEFAULT_DEVELOPER_POLICY,
	type DeveloperPolicy,
	PERSONAL_TOKEN_PREFIX,
	scopesForRole,
} from '@mu/shared';
import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service.js';
import { apiApps, apiTokens, settings, users } from '../../database/schema/index.js';
import type { ApiPrincipal } from './api-principal.js';
import { parseScopes } from './parse-scopes.js';

/** Settings key of the admin developer policy blob. */
export const DEVELOPER_POLICY_KEY = 'developer';

const CACHE_MS = 60_000;
const TOUCH_MS = 60_000;
/** Above this many cached lookups, expired entries are pruned on insert. */
const CACHE_PRUNE_SIZE = 1000;

type CacheEntry = { p: ApiPrincipal; at: number };

/** Cache a resolved principal. Misses are never cached (a bogus token must not grow memory). */
function remember(map: Map<string, CacheEntry>, key: string, p: ApiPrincipal | null): void {
	if (!p) {
		map.delete(key);
		return;
	}
	const now = Date.now();
	if (map.size >= CACHE_PRUNE_SIZE) {
		for (const [k, v] of map) if (now - v.at >= CACHE_MS) map.delete(k);
		// Still full of live entries: drop the oldest (Map keeps insertion order).
		while (map.size >= CACHE_PRUNE_SIZE) {
			const oldest = map.keys().next().value;
			if (oldest === undefined) break;
			map.delete(oldest);
		}
	}
	map.set(key, { p, at: now });
}

export function hashSecret(secret: string): string {
	return createHash('sha256').update(secret).digest('hex');
}

/** New token secret: `<prefix><43 base64url chars>` (256 bits). */
export function generateSecret(prefix: string): string {
	return `${prefix}${randomBytes(32).toString('base64url')}`;
}

export function isApiTokenSecret(value: string | null | undefined): value is string {
	return (
		typeof value === 'string' &&
		(value.startsWith(PERSONAL_TOKEN_PREFIX) || value.startsWith(APP_TOKEN_PREFIX))
	);
}

/**
 * Resolves API-token secrets (and token ids, for media tokens) to principals.
 *
 * Lives in `common/` so the global JwtAuthGuard can use it without importing
 * the api-access feature module. Token CRUD lives in `api-access/`; it calls
 * `invalidate()` after any change. The user's CURRENT role is read on every
 * (cache-missed) lookup, so a role change or disable applies within 60s.
 */
@Injectable()
export class ApiTokenVerifier {
	private readonly byHash = new Map<string, CacheEntry>();
	private readonly byId = new Map<string, CacheEntry>();
	private readonly touched = new Map<string, number>();
	private policyCache: { v: DeveloperPolicy; at: number } | null = null;

	constructor(private readonly database: DatabaseService) {}

	resolveSecret(secret: string): ApiPrincipal | null {
		const hash = hashSecret(secret);
		const hit = this.byHash.get(hash);
		if (hit && Date.now() - hit.at < CACHE_MS) return hit.p;
		const p = this.load(eq(apiTokens.keyHash, hash));
		remember(this.byHash, hash, p);
		return p;
	}

	resolveId(tokenId: string): ApiPrincipal | null {
		const hit = this.byId.get(tokenId);
		if (hit && Date.now() - hit.at < CACHE_MS) return hit.p;
		const p = this.load(eq(apiTokens.id, tokenId));
		remember(this.byId, tokenId, p);
		return p;
	}

	/** Record use (throttled to one write per token per minute). */
	touch(tokenId: string, ip: string | undefined): void {
		const now = Date.now();
		if (now - (this.touched.get(tokenId) ?? 0) < TOUCH_MS) return;
		this.touched.set(tokenId, now);
		try {
			this.database.db
				.update(apiTokens)
				.set({ lastUsedAt: new Date(now).toISOString(), lastUsedIp: ip ?? null })
				.where(eq(apiTokens.id, tokenId))
				.run();
		} catch {
			/* never fail a request on bookkeeping */
		}
	}

	policy(): DeveloperPolicy {
		if (this.policyCache && Date.now() - this.policyCache.at < CACHE_MS)
			return this.policyCache.v;
		let v = DEFAULT_DEVELOPER_POLICY;
		try {
			const row = this.database.db
				.select()
				.from(settings)
				.where(eq(settings.key, DEVELOPER_POLICY_KEY))
				.get();
			if (row?.value) v = normalizePolicy(JSON.parse(row.value));
		} catch {
			/* defaults */
		}
		this.policyCache = { v, at: Date.now() };
		return v;
	}

	/** Drop cached lookups (after create/revoke/role change/policy change). */
	invalidate(): void {
		this.byHash.clear();
		this.byId.clear();
		this.policyCache = null;
	}

	private load(where: ReturnType<typeof eq>): ApiPrincipal | null {
		const row = this.database.db
			.select({
				id: apiTokens.id,
				userId: apiTokens.userId,
				appId: apiTokens.appId,
				scopes: apiTokens.scopes,
				expiresAt: apiTokens.expiresAt,
				revokedAt: apiTokens.revokedAt,
				role: users.role,
				disabled: users.disabled,
				approved: users.approved,
				appEnabled: apiApps.enabled,
				appScopes: apiApps.allowedScopes,
			})
			.from(apiTokens)
			.innerJoin(users, eq(users.id, apiTokens.userId))
			.leftJoin(apiApps, eq(apiApps.id, apiTokens.appId))
			.where(where)
			.get();
		if (!row || row.revokedAt || row.disabled || row.approved === false) return null;
		if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) return null;
		const policy = this.policy();
		if (row.appId) {
			if (!policy.allowApps || !row.appEnabled) return null;
		} else if (!policy.allowPersonalTokens) return null;

		const isApp = !!row.appId;
		const allowed = new Set<ApiScope>(scopesForRole(row.role, { app: isApp }));
		const appAllowed = isApp ? new Set(parseScopes(row.appScopes)) : null;
		const scopes = parseScopes(row.scopes).filter(
			(s) => allowed.has(s) && (!appAllowed || appAllowed.has(s)),
		);
		return {
			sub: row.userId,
			id: row.userId,
			role: row.role,
			scopes,
			auth: isApp ? 'app' : 'token',
			tokenId: row.id,
			appId: row.appId ?? null,
		};
	}
}

export function normalizePolicy(raw: unknown): DeveloperPolicy {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<DeveloperPolicy>;
	const days = Number(r.maxTokenDays);
	return {
		allowPersonalTokens:
			typeof r.allowPersonalTokens === 'boolean'
				? r.allowPersonalTokens
				: DEFAULT_DEVELOPER_POLICY.allowPersonalTokens,
		allowApps:
			typeof r.allowApps === 'boolean' ? r.allowApps : DEFAULT_DEVELOPER_POLICY.allowApps,
		maxTokenDays: Number.isFinite(days) && days > 0 ? Math.floor(days) : 0,
	};
}
