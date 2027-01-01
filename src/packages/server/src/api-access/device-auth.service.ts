import { randomBytes, randomInt } from 'node:crypto';
import {
	type DeviceCodeResponse,
	type DeviceLookupResponse,
	type DeviceTokenError,
	type DeviceTokenResponse,
	normalizeScopes,
	nowISO,
	scopesForRole,
} from '@mu/shared';
import {
	BadRequestException,
	ForbiddenException,
	Injectable,
	NotFoundException,
} from '@nestjs/common';
import { and, eq, lt } from 'drizzle-orm';
import { ApiTokenVerifier, hashSecret, parseScopes } from '../common/api-access/index.js';
import { DatabaseService } from '../database/database.service.js';
import { type DeviceCode, deviceCodes, users } from '../database/schema/index.js';
import { ApiAppsService } from './api-apps.service.js';
import { ApiTokensService } from './api-tokens.service.js';

const CODE_TTL_S = 600;
const POLL_INTERVAL_S = 5;
/** No vowels / look-alikes, so codes can't spell words or be misread. */
const USER_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ23456789';

function deviceError(error: DeviceTokenError, message: string): BadRequestException {
	return new BadRequestException({ statusCode: 400, error, message });
}

/**
 * OAuth 2.0 device-authorization-style pairing for registered apps (TVs):
 * the device gets a short user code, the member approves it at `/link`
 * while signed in, and the device's poll then receives an `mu_app_` token
 * bound to that member (scopes = requested ∩ app allowed ∩ member's role).
 */
@Injectable()
export class DeviceAuthService {
	constructor(
		private readonly database: DatabaseService,
		private readonly apps: ApiAppsService,
		private readonly tokens: ApiTokensService,
		private readonly verifier: ApiTokenVerifier,
	) {}

	requestCode(
		body: { clientId?: string; scopes?: unknown; deviceName?: string },
		baseUrl: string,
	): DeviceCodeResponse {
		if (!this.verifier.policy().allowApps) {
			throw new ForbiddenException('Third-party apps are turned off on this server');
		}
		const app = body?.clientId ? this.apps.findEnabledByClientId(String(body.clientId)) : null;
		if (!app)
			throw new BadRequestException({
				statusCode: 400,
				error: 'invalid_client',
				message: 'Unknown or disabled clientId',
			});
		const allowed = parseScopes(app.allowedScopes);
		const requested = body?.scopes ? normalizeScopes(body.scopes) : allowed;
		const scopes = requested.filter((s) => allowed.includes(s));
		if (scopes.length === 0)
			throw new BadRequestException({
				statusCode: 400,
				error: 'invalid_scope',
				message: 'No requested scope is allowed for this app',
			});

		this.purgeExpired();
		const deviceCode = randomBytes(32).toString('base64url');
		const userCode = this.newUserCode();
		const now = Date.now();
		this.database.db
			.insert(deviceCodes)
			.values({
				id: crypto.randomUUID(),
				deviceCodeHash: hashSecret(deviceCode),
				userCode,
				appId: app.id,
				scopes: JSON.stringify(scopes),
				deviceName:
					typeof body?.deviceName === 'string'
						? body.deviceName.trim().slice(0, 60) || null
						: null,
				status: 'pending',
				expiresAt: new Date(now + CODE_TTL_S * 1000).toISOString(),
				createdAt: new Date(now).toISOString(),
			})
			.run();
		const verificationUri = `${baseUrl}/link`;
		return {
			deviceCode,
			userCode,
			verificationUri,
			verificationUriComplete: `${verificationUri}?code=${encodeURIComponent(userCode)}`,
			interval: POLL_INTERVAL_S,
			expiresIn: CODE_TTL_S,
		};
	}

	/** Device poll. Throws the RFC 8628-style errors until approved. */
	pollToken(deviceCodeRaw: string | undefined): DeviceTokenResponse {
		if (!deviceCodeRaw) throw deviceError('expired_token', 'deviceCode is required');
		const row = this.database.db
			.select()
			.from(deviceCodes)
			.where(eq(deviceCodes.deviceCodeHash, hashSecret(String(deviceCodeRaw))))
			.get();
		if (!row || row.status === 'consumed' || Date.parse(row.expiresAt) <= Date.now()) {
			throw deviceError('expired_token', 'The code expired. Start pairing again.');
		}
		if (row.status === 'denied')
			throw deviceError('access_denied', 'The member denied this device');
		if (row.status === 'pending') {
			const last = row.lastPolledAt ? Date.parse(row.lastPolledAt) : 0;
			this.database.db
				.update(deviceCodes)
				.set({ lastPolledAt: nowISO() })
				.where(eq(deviceCodes.id, row.id))
				.run();
			if (Date.now() - last < (POLL_INTERVAL_S - 1) * 1000) {
				throw deviceError('slow_down', `Poll at most every ${POLL_INTERVAL_S} seconds`);
			}
			throw deviceError('authorization_pending', 'Waiting for the member to approve');
		}
		// approved → issue once
		const user = row.userId
			? this.database.db.select().from(users).where(eq(users.id, row.userId)).get()
			: null;
		if (!user || user.disabled || user.approved === false)
			throw deviceError('access_denied', 'The approving account is not available');
		const app = this.apps.get(row.appId);
		const scopes = parseScopes(row.scopes).filter((s) =>
			scopesForRole(user.role, { app: true }).includes(s),
		);
		if (scopes.length === 0)
			throw deviceError(
				'access_denied',
				'The approving account can no longer grant any scope',
			);
		const issued = this.tokens.issueAppToken(user.id, app, scopes, row.deviceName ?? null);
		this.database.db
			.update(deviceCodes)
			.set({ status: 'consumed', tokenId: issued.token.id })
			.where(eq(deviceCodes.id, row.id))
			.run();
		return {
			accessToken: issued.secret,
			tokenType: 'Bearer',
			scopes: issued.token.scopes,
			user: {
				id: user.id,
				username: user.username,
				displayName: user.displayName ?? null,
				role: user.role,
			},
		};
	}

	lookup(userCode: string, viewer: { role: string }): DeviceLookupResponse {
		const row = this.pending(userCode);
		const app = this.apps.get(row.appId);
		const roleScopes = scopesForRole(viewer.role, { app: true });
		const dto = this.apps.toDto(app);
		return {
			app: {
				id: dto.id,
				clientId: dto.clientId,
				name: dto.name,
				description: dto.description,
				homepageUrl: dto.homepageUrl,
				iconUrl: dto.iconUrl,
				official: dto.official,
			},
			scopes: parseScopes(row.scopes).filter((s) => roleScopes.includes(s)),
			deviceName: row.deviceName ?? null,
			expiresAt: row.expiresAt,
		};
	}

	approve(userCode: string, viewer: { id: string; role: string }, narrowTo?: unknown): void {
		const row = this.pending(userCode);
		const roleScopes = scopesForRole(viewer.role, { app: true });
		let scopes = parseScopes(row.scopes).filter((s) => roleScopes.includes(s));
		if (narrowTo != null) {
			const keep = new Set(normalizeScopes(narrowTo));
			scopes = scopes.filter((s) => keep.has(s));
		}
		if (scopes.length === 0) throw new BadRequestException('No scope left to grant');
		this.database.db
			.update(deviceCodes)
			.set({ status: 'approved', userId: viewer.id, scopes: JSON.stringify(scopes) })
			.where(eq(deviceCodes.id, row.id))
			.run();
	}

	deny(userCode: string): void {
		const row = this.pending(userCode);
		this.database.db
			.update(deviceCodes)
			.set({ status: 'denied' })
			.where(eq(deviceCodes.id, row.id))
			.run();
	}

	private pending(userCode: string): DeviceCode {
		const code = normalizeUserCode(userCode);
		const row = this.database.db
			.select()
			.from(deviceCodes)
			.where(and(eq(deviceCodes.userCode, code), eq(deviceCodes.status, 'pending')))
			.get();
		if (!row || Date.parse(row.expiresAt) <= Date.now()) {
			throw new NotFoundException(
				'Code not found or expired. Check the code on your device.',
			);
		}
		return row;
	}

	private newUserCode(): string {
		for (let attempt = 0; attempt < 5; attempt++) {
			let s = '';
			for (let i = 0; i < 8; i++)
				s += USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)];
			const code = `${s.slice(0, 4)}-${s.slice(4)}`;
			const clash = this.database.db
				.select({ id: deviceCodes.id })
				.from(deviceCodes)
				.where(eq(deviceCodes.userCode, code))
				.get();
			if (!clash) return code;
		}
		throw new Error('Could not allocate a pairing code');
	}

	private purgeExpired(): void {
		this.database.db
			.delete(deviceCodes)
			.where(lt(deviceCodes.expiresAt, new Date(Date.now() - 3_600_000).toISOString()))
			.run();
	}
}

/** "k7qf2m9d" / "K7QF 2M9D" → "K7QF-2M9D". */
export function normalizeUserCode(raw: string): string {
	const s = String(raw ?? '')
		.toUpperCase()
		.replace(/[^A-Z0-9]/g, '');
	return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4)}` : s;
}
