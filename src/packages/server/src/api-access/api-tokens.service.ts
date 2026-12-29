import {
	APP_TOKEN_PREFIX,
	type ApiScope,
	type ApiTokenDto,
	type ConnectedAppDto,
	type CreateApiTokenRequest,
	type CreateApiTokenResponse,
	normalizeScopes,
	nowISO,
	PERSONAL_TOKEN_PREFIX,
	scopesForRole,
} from '@mu/shared';
import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { ApiTokenVerifier, generateSecret, hashSecret } from '../common/api-access/index.js';
import { DatabaseService } from '../database/database.service.js';
import { apiApps, apiTokens, users } from '../database/schema/index.js';

const DISPLAY_PREFIX_LEN = 12;
const DAY_MS = 86_400_000;

function parseScopes(raw: string | null): ApiScope[] {
	try {
		return normalizeScopes(raw ? JSON.parse(raw) : []);
	} catch {
		return [];
	}
}

/** Personal + app token storage: create, list, revoke. */
@Injectable()
export class ApiTokensService {
	constructor(
		private readonly database: DatabaseService,
		private readonly verifier: ApiTokenVerifier,
	) {}

	/** Create a personal access token for `user` (scopes capped by role). */
	createPersonal(
		user: { id: string; role: string },
		body: CreateApiTokenRequest,
	): CreateApiTokenResponse {
		const policy = this.verifier.policy();
		if (!policy.allowPersonalTokens) {
			throw new ForbiddenException('Personal API tokens are turned off on this server');
		}
		const name = String(body?.name ?? '')
			.trim()
			.slice(0, 80);
		if (!name) throw new BadRequestException('Token name is required');
		const scopes = this.capScopes(body?.scopes, user.role, false);
		return this.insert({
			userId: user.id,
			appId: null,
			name,
			scopes,
			prefix: PERSONAL_TOKEN_PREFIX,
			expiresInDays: body?.expiresInDays ?? null,
		});
	}

	/** Issue a token for a registered app (device pairing). */
	issueAppToken(
		userId: string,
		app: { id: string; name: string },
		scopes: ApiScope[],
		deviceName: string | null,
	): CreateApiTokenResponse {
		const name = deviceName ? `${app.name} — ${deviceName}`.slice(0, 80) : app.name;
		return this.insert({
			userId,
			appId: app.id,
			name,
			scopes,
			prefix: APP_TOKEN_PREFIX,
			expiresInDays: null,
		});
	}

	/** Keep known scopes the role (and app rule) allows; error when none remain. */
	capScopes(raw: unknown, role: string, app: boolean): ApiScope[] {
		const allowed = new Set(scopesForRole(role, { app }));
		const scopes = normalizeScopes(raw).filter((s) => allowed.has(s));
		if (scopes.length === 0)
			throw new BadRequestException('Pick at least one scope your role allows');
		return scopes;
	}

	listForUser(userId: string): ApiTokenDto[] {
		return this.query(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt))).map((r) =>
			this.toDto(r),
		);
	}

	listAll(): ApiTokenDto[] {
		return this.query(isNull(apiTokens.revokedAt)).map((r) => this.toDto(r, true));
	}

	connectedApps(userId: string): ConnectedAppDto[] {
		const byApp = new Map<string, ConnectedAppDto>();
		for (const r of this.query(
			and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)),
		)) {
			if (!r.appId || !r.appClientId) continue;
			let entry = byApp.get(r.appId);
			if (!entry) {
				entry = {
					app: {
						id: r.appId,
						clientId: r.appClientId,
						name: r.appName ?? '',
						description: r.appDescription ?? null,
						homepageUrl: r.appHomepageUrl ?? null,
						iconUrl: r.appIconUrl ?? null,
						official: !!r.appOfficial,
					},
					tokens: [],
				};
				byApp.set(r.appId, entry);
			}
			const d = this.toDto(r);
			entry.tokens.push({
				id: d.id,
				name: d.name,
				prefix: d.prefix,
				scopes: d.scopes,
				createdAt: d.createdAt,
				lastUsedAt: d.lastUsedAt,
			});
		}
		return [...byApp.values()];
	}

	revokeForUser(userId: string, tokenId: string): void {
		const n = this.database.db
			.update(apiTokens)
			.set({ revokedAt: nowISO() })
			.where(
				and(
					eq(apiTokens.id, tokenId),
					eq(apiTokens.userId, userId),
					isNull(apiTokens.revokedAt),
				),
			)
			.run().changes;
		if (!n) throw new NotFoundException('Token not found');
		this.verifier.invalidate();
	}

	revokeAppForUser(userId: string, appId: string): number {
		const n = this.database.db
			.update(apiTokens)
			.set({ revokedAt: nowISO() })
			.where(
				and(
					eq(apiTokens.appId, appId),
					eq(apiTokens.userId, userId),
					isNull(apiTokens.revokedAt),
				),
			)
			.run().changes;
		this.verifier.invalidate();
		return n;
	}

	revokeAny(tokenId: string): void {
		const n = this.database.db
			.update(apiTokens)
			.set({ revokedAt: nowISO() })
			.where(and(eq(apiTokens.id, tokenId), isNull(apiTokens.revokedAt)))
			.run().changes;
		if (!n) throw new NotFoundException('Token not found');
		this.verifier.invalidate();
	}

	/** Token metadata for whoami. */
	getMeta(tokenId: string): ApiTokenDto | null {
		const r = this.query(eq(apiTokens.id, tokenId))[0];
		return r ? this.toDto(r) : null;
	}

	private insert(input: {
		userId: string;
		appId: string | null;
		name: string;
		scopes: ApiScope[];
		prefix: string;
		expiresInDays: number | null;
	}): CreateApiTokenResponse {
		const { maxTokenDays } = this.verifier.policy();
		let days = Number(input.expiresInDays) > 0 ? Math.floor(Number(input.expiresInDays)) : 0;
		if (maxTokenDays > 0 && (days === 0 || days > maxTokenDays)) days = maxTokenDays;
		const secret = generateSecret(input.prefix);
		const now = nowISO();
		const id = crypto.randomUUID();
		this.database.db
			.insert(apiTokens)
			.values({
				id,
				userId: input.userId,
				appId: input.appId,
				name: input.name,
				prefix: secret.slice(0, DISPLAY_PREFIX_LEN),
				keyHash: hashSecret(secret),
				scopes: JSON.stringify(input.scopes),
				createdAt: now,
				expiresAt: days > 0 ? new Date(Date.now() + days * DAY_MS).toISOString() : null,
			})
			.run();
		this.verifier.invalidate();
		const token = this.getMeta(id);
		if (!token) throw new Error('Token insert failed');
		return { token, secret };
	}

	private query(where: ReturnType<typeof and>) {
		return this.database.db
			.select({
				id: apiTokens.id,
				userId: apiTokens.userId,
				appId: apiTokens.appId,
				name: apiTokens.name,
				prefix: apiTokens.prefix,
				scopes: apiTokens.scopes,
				createdAt: apiTokens.createdAt,
				lastUsedAt: apiTokens.lastUsedAt,
				expiresAt: apiTokens.expiresAt,
				username: users.username,
				displayName: users.displayName,
				appClientId: apiApps.clientId,
				appName: apiApps.name,
				appDescription: apiApps.description,
				appHomepageUrl: apiApps.homepageUrl,
				appIconUrl: apiApps.iconUrl,
				appOfficial: apiApps.official,
			})
			.from(apiTokens)
			.innerJoin(users, eq(users.id, apiTokens.userId))
			.leftJoin(apiApps, eq(apiApps.id, apiTokens.appId))
			.where(where)
			.orderBy(desc(apiTokens.createdAt))
			.all();
	}

	private toDto(r: ReturnType<ApiTokensService['query']>[number], withUser = false): ApiTokenDto {
		return {
			id: r.id,
			name: r.name,
			prefix: r.prefix,
			scopes: parseScopes(r.scopes),
			createdAt: r.createdAt,
			lastUsedAt: r.lastUsedAt ?? null,
			expiresAt: r.expiresAt ?? null,
			app:
				r.appId && r.appClientId
					? { id: r.appId, clientId: r.appClientId, name: r.appName ?? '' }
					: null,
			...(withUser
				? {
						user: {
							id: r.userId,
							username: r.username,
							displayName: r.displayName ?? null,
						},
					}
				: {}),
		};
	}
}
