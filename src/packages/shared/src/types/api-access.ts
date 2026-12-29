import type { ApiScope } from '../permissions/scopes.js';

/** Personal tokens start `mu_pat_`, app tokens `mu_app_`. */
export const PERSONAL_TOKEN_PREFIX = 'mu_pat_';
export const APP_TOKEN_PREFIX = 'mu_app_';

export interface ApiTokenDto {
	id: string;
	name: string;
	/** First characters of the secret, for recognising it ("mu_pat_Ab12…"). */
	prefix: string;
	scopes: ApiScope[];
	createdAt: string;
	lastUsedAt: string | null;
	expiresAt: string | null;
	/** Set for tokens issued to a registered app via device pairing. */
	app: { id: string; clientId: string; name: string } | null;
	/** Admin lists only. */
	user?: { id: string; username: string; displayName: string | null };
}

export interface CreateApiTokenRequest {
	name: string;
	scopes: ApiScope[];
	/** null / 0 = never expires (unless the server caps it). */
	expiresInDays?: number | null;
}

export interface CreateApiTokenResponse {
	token: ApiTokenDto;
	/** The full secret. Shown once; only a hash is stored. */
	secret: string;
}

export interface ApiAppDto {
	id: string;
	/** Public id an app sends to start device pairing. Not a secret. */
	clientId: string;
	name: string;
	description: string | null;
	homepageUrl: string | null;
	iconUrl: string | null;
	allowedScopes: ApiScope[];
	official: boolean;
	enabled: boolean;
	createdAt: string;
	/** Admin lists: active tokens issued to this app. */
	tokenCount?: number;
}

export interface UpsertApiAppRequest {
	name: string;
	description?: string | null;
	homepageUrl?: string | null;
	iconUrl?: string | null;
	allowedScopes: ApiScope[];
	official?: boolean;
	enabled?: boolean;
}

export interface ConnectedAppDto {
	app: Pick<
		ApiAppDto,
		'id' | 'clientId' | 'name' | 'description' | 'homepageUrl' | 'iconUrl' | 'official'
	>;
	tokens: Pick<ApiTokenDto, 'id' | 'name' | 'prefix' | 'scopes' | 'createdAt' | 'lastUsedAt'>[];
}

export interface DeveloperPolicy {
	allowPersonalTokens: boolean;
	allowApps: boolean;
	/** Max token lifetime in days; 0 = no cap. */
	maxTokenDays: number;
}

export const DEFAULT_DEVELOPER_POLICY: DeveloperPolicy = {
	allowPersonalTokens: true,
	allowApps: true,
	maxTokenDays: 0,
};

export interface DeviceCodeRequest {
	clientId: string;
	scopes?: ApiScope[];
	deviceName?: string;
}

export interface DeviceCodeResponse {
	deviceCode: string;
	userCode: string;
	verificationUri: string;
	verificationUriComplete: string;
	/** Seconds the device should wait between polls. */
	interval: number;
	expiresIn: number;
}

export type DeviceTokenError =
	| 'authorization_pending'
	| 'slow_down'
	| 'expired_token'
	| 'access_denied';

export interface DeviceTokenResponse {
	accessToken: string;
	tokenType: 'Bearer';
	scopes: ApiScope[];
	user: { id: string; username: string; displayName: string | null; role: string };
}

export interface DeviceLookupResponse {
	app: Pick<
		ApiAppDto,
		'id' | 'clientId' | 'name' | 'description' | 'homepageUrl' | 'iconUrl' | 'official'
	>;
	/** Scopes the app asks for, already capped to the viewer's role. */
	scopes: ApiScope[];
	deviceName: string | null;
	expiresAt: string;
}

export type AuthKind = 'password' | 'token' | 'app';

export interface WhoAmIResponse {
	user: { id: string; username: string; displayName: string | null; role: string };
	auth: AuthKind;
	/** null = password session (full role rights). */
	scopes: ApiScope[] | null;
	token: { id: string; name: string; prefix: string; expiresAt: string | null } | null;
	app: { id: string; clientId: string; name: string } | null;
}

export interface HelpDocSummary {
	slug: string;
	title: string;
	summary: string;
}

export interface HelpDoc extends HelpDocSummary {
	markdown: string;
}
