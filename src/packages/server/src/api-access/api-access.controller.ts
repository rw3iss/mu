import type {
	ApiAppDto,
	ApiTokenDto,
	ConnectedAppDto,
	CreateApiTokenRequest,
	CreateApiTokenResponse,
	DeveloperPolicy,
	DeviceCodeResponse,
	DeviceLookupResponse,
	DeviceTokenResponse,
	UpsertApiAppRequest,
	WhoAmIResponse,
} from '@mu/shared';
import {
	Body,
	Controller,
	Delete,
	ForbiddenException,
	Get,
	HttpCode,
	Param,
	Post,
	Put,
	Req,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { isApiPrincipal } from '../common/api-access/index.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { Public } from '../common/decorators/public.decorator.js';
import { RequireAction } from '../common/decorators/require-action.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { clientIp, RateLimiterService } from '../common/rate-limit/rate-limiter.service.js';
import { DatabaseService } from '../database/database.service.js';
import { users } from '../database/schema/index.js';
import { ApiAppsService } from './api-apps.service.js';
import { ApiTokensService } from './api-tokens.service.js';
import { DeveloperPolicyService } from './developer-policy.service.js';
import { DeviceAuthService } from './device-auth.service.js';
import { requestOrigin } from './request-origin.js';

function userOf(u: any): { id: string; role: string } {
	return { id: u?.sub ?? u?.id, role: u?.role };
}

/** Token management must come from a signed-in browser session, never a token. */
function requirePasswordSession(user: unknown): void {
	if (isApiPrincipal(user)) {
		throw new ForbiddenException('Use a signed-in session (not an API token) for this');
	}
}

@Controller('auth')
export class WhoAmIController {
	constructor(
		private readonly database: DatabaseService,
		private readonly tokens: ApiTokensService,
	) {}

	/** Who the caller is and what the credential may do. */
	@RequireAction('view:library')
	@Get('whoami')
	whoami(@CurrentUser() user: any): WhoAmIResponse {
		const id = user?.sub ?? user?.id;
		const row = this.database.db.select().from(users).where(eq(users.id, id)).get();
		if (!row) throw new ForbiddenException('No user context');
		const base = {
			user: {
				id: row.id,
				username: row.username,
				displayName: row.displayName ?? null,
				role: row.role,
			},
		};
		if (!isApiPrincipal(user))
			return { ...base, auth: 'password', scopes: null, token: null, app: null };
		const meta = this.tokens.getMeta(user.tokenId);
		return {
			...base,
			auth: user.auth,
			scopes: user.scopes,
			token: meta
				? { id: meta.id, name: meta.name, prefix: meta.prefix, expiresAt: meta.expiresAt }
				: null,
			app: meta?.app ?? null,
		};
	}
}

@Controller('me')
export class MeApiController {
	constructor(private readonly tokens: ApiTokensService) {}

	@RequireAction('view:own-data')
	@Get('tokens')
	list(@CurrentUser('id') userId: string): ApiTokenDto[] {
		return this.tokens.listForUser(userId);
	}

	@RequireAction('edit:own-settings')
	@Post('tokens')
	create(@CurrentUser() user: any, @Body() body: CreateApiTokenRequest): CreateApiTokenResponse {
		requirePasswordSession(user);
		return this.tokens.createPersonal(userOf(user), body);
	}

	@RequireAction('edit:own-settings')
	@Delete('tokens/:id')
	revoke(@CurrentUser('id') userId: string, @Param('id') id: string) {
		this.tokens.revokeForUser(userId, id);
		return { ok: true };
	}

	@RequireAction('view:own-data')
	@Get('apps')
	apps(@CurrentUser('id') userId: string): ConnectedAppDto[] {
		return this.tokens.connectedApps(userId);
	}

	@RequireAction('edit:own-settings')
	@Delete('apps/:appId')
	disconnect(@CurrentUser('id') userId: string, @Param('appId') appId: string) {
		return { ok: true, revoked: this.tokens.revokeAppForUser(userId, appId) };
	}
}

@Controller('apps/device')
export class DeviceController {
	constructor(
		private readonly device: DeviceAuthService,
		private readonly limiter: RateLimiterService,
	) {}

	@Public()
	@Post('code')
	@HttpCode(200)
	code(@Body() body: any, @Req() req: any): DeviceCodeResponse {
		this.limiter.hit(`device-code:${clientIp(req)}`, 10, 60_000);
		return this.device.requestCode(body, requestOrigin(req));
	}

	@Public()
	@Post('token')
	@HttpCode(200)
	token(@Body() body: { deviceCode?: string }, @Req() req: any): DeviceTokenResponse {
		this.limiter.hit(`device-token:${clientIp(req)}`, 60, 60_000);
		return this.device.pollToken(body?.deviceCode);
	}

	@RequireAction('view:own-data')
	@Get('lookup/:userCode')
	lookup(@Param('userCode') userCode: string, @CurrentUser() user: any): DeviceLookupResponse {
		requirePasswordSession(user);
		return this.device.lookup(userCode, userOf(user));
	}

	@RequireAction('edit:own-settings')
	@Post('approve')
	@HttpCode(200)
	approve(@Body() body: { userCode?: string; scopes?: unknown }, @CurrentUser() user: any) {
		requirePasswordSession(user);
		this.device.approve(String(body?.userCode ?? ''), userOf(user), body?.scopes);
		return { ok: true };
	}

	@RequireAction('edit:own-settings')
	@Post('deny')
	@HttpCode(200)
	deny(@Body() body: { userCode?: string }, @CurrentUser() user: any) {
		requirePasswordSession(user);
		this.device.deny(String(body?.userCode ?? ''));
		return { ok: true };
	}
}

@Roles('admin')
@Controller('admin')
export class AdminApiController {
	constructor(
		private readonly apps: ApiAppsService,
		private readonly tokens: ApiTokensService,
		private readonly policy: DeveloperPolicyService,
	) {}

	@RequireAction('admin:server')
	@Get('apps')
	listApps(): ApiAppDto[] {
		return this.apps.list();
	}

	@RequireAction('admin:server')
	@Post('apps')
	createApp(@Body() body: UpsertApiAppRequest, @CurrentUser('id') adminId: string): ApiAppDto {
		return this.apps.create(body, adminId ?? null);
	}

	@RequireAction('admin:server')
	@Put('apps/:id')
	updateApp(@Param('id') id: string, @Body() body: UpsertApiAppRequest): ApiAppDto {
		return this.apps.update(id, body);
	}

	@RequireAction('admin:server')
	@Delete('apps/:id')
	deleteApp(@Param('id') id: string) {
		this.apps.remove(id);
		return { ok: true };
	}

	@RequireAction('admin:server')
	@Get('tokens')
	listTokens(): ApiTokenDto[] {
		return this.tokens.listAll();
	}

	@RequireAction('admin:server')
	@Delete('tokens/:id')
	revokeToken(@Param('id') id: string) {
		this.tokens.revokeAny(id);
		return { ok: true };
	}

	@RequireAction('admin:server')
	@Get('developer/policy')
	getPolicy(): DeveloperPolicy {
		return this.policy.get();
	}

	@RequireAction('admin:server')
	@Put('developer/policy')
	setPolicy(@Body() body: unknown): DeveloperPolicy {
		return this.policy.set(body);
	}
}
