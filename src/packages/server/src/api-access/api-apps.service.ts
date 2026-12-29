import { randomBytes } from 'node:crypto';
import {
	API_SCOPES,
	type ApiAppDto,
	normalizeScopes,
	nowISO,
	type UpsertApiAppRequest,
} from '@mu/shared';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import { ApiTokenVerifier } from '../common/api-access/index.js';
import { DatabaseService } from '../database/database.service.js';
import { type ApiApp, apiApps, apiTokens } from '../database/schema/index.js';

const PERSONAL_ONLY = new Set(API_SCOPES.filter((s) => s.personalOnly).map((s) => s.id));

/** Admin registry of third-party apps (device-pairing clients). */
@Injectable()
export class ApiAppsService {
	constructor(
		private readonly database: DatabaseService,
		private readonly verifier: ApiTokenVerifier,
	) {}

	list(): ApiAppDto[] {
		const counts = new Map(
			this.database.db
				.select({ appId: apiTokens.appId, n: count() })
				.from(apiTokens)
				.where(isNull(apiTokens.revokedAt))
				.groupBy(apiTokens.appId)
				.all()
				.map((r) => [r.appId, r.n]),
		);
		return this.database.db
			.select()
			.from(apiApps)
			.orderBy(desc(apiApps.createdAt))
			.all()
			.map((a) => ({ ...this.toDto(a), tokenCount: counts.get(a.id) ?? 0 }));
	}

	get(id: string): ApiApp {
		const app = this.database.db.select().from(apiApps).where(eq(apiApps.id, id)).get();
		if (!app) throw new NotFoundException('App not found');
		return app;
	}

	/** Enabled app by public client id, or null. */
	findEnabledByClientId(clientId: string): ApiApp | null {
		return (
			this.database.db
				.select()
				.from(apiApps)
				.where(and(eq(apiApps.clientId, clientId), eq(apiApps.enabled, true)))
				.get() ?? null
		);
	}

	create(body: UpsertApiAppRequest, adminId: string | null): ApiAppDto {
		const values = this.validate(body);
		const app: ApiApp = {
			id: crypto.randomUUID(),
			clientId: `mu_client_${randomBytes(12).toString('base64url')}`,
			createdBy: adminId,
			createdAt: nowISO(),
			...values,
		};
		this.database.db.insert(apiApps).values(app).run();
		return this.toDto(app);
	}

	update(id: string, body: UpsertApiAppRequest): ApiAppDto {
		this.get(id);
		this.database.db.update(apiApps).set(this.validate(body)).where(eq(apiApps.id, id)).run();
		this.verifier.invalidate();
		return this.toDto(this.get(id));
	}

	/** Delete the app; its tokens + pending pairings cascade (FK). */
	remove(id: string): void {
		this.get(id);
		this.database.db.delete(apiTokens).where(eq(apiTokens.appId, id)).run();
		this.database.db.delete(apiApps).where(eq(apiApps.id, id)).run();
		this.verifier.invalidate();
	}

	toDto(a: ApiApp): ApiAppDto {
		return {
			id: a.id,
			clientId: a.clientId,
			name: a.name,
			description: a.description ?? null,
			homepageUrl: a.homepageUrl ?? null,
			iconUrl: a.iconUrl ?? null,
			allowedScopes: normalizeScopes(safeParse(a.allowedScopes)),
			official: !!a.official,
			enabled: !!a.enabled,
			createdAt: a.createdAt,
		};
	}

	private validate(body: UpsertApiAppRequest) {
		const name = String(body?.name ?? '')
			.trim()
			.slice(0, 80);
		if (!name) throw new BadRequestException('App name is required');
		const allowedScopes = normalizeScopes(body?.allowedScopes).filter(
			(s) => !PERSONAL_ONLY.has(s),
		);
		if (allowedScopes.length === 0) throw new BadRequestException('Pick at least one scope');
		const url = (v: unknown) => {
			const s = typeof v === 'string' ? v.trim() : '';
			if (!s) return null;
			if (!/^https?:\/\//i.test(s))
				throw new BadRequestException('URLs must start with http(s)://');
			return s.slice(0, 500);
		};
		return {
			name,
			description:
				typeof body?.description === 'string'
					? body.description.trim().slice(0, 500) || null
					: null,
			homepageUrl: url(body?.homepageUrl),
			iconUrl: url(body?.iconUrl),
			allowedScopes: JSON.stringify(allowedScopes),
			official: !!body?.official,
			enabled: body?.enabled !== false,
		};
	}
}

function safeParse(raw: string | null): unknown {
	try {
		return raw ? JSON.parse(raw) : [];
	} catch {
		return [];
	}
}
