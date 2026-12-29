import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { users } from './users.ts';

/** Third-party apps registered by an admin (device-pairing clients). */
export const apiApps = sqliteTable('api_apps', {
	id: text('id').primaryKey(),
	/** Public identifier the app sends to start pairing. Not a secret. */
	clientId: text('client_id').notNull().unique(),
	name: text('name').notNull(),
	description: text('description'),
	homepageUrl: text('homepage_url'),
	iconUrl: text('icon_url'),
	/** JSON ApiScope[] — the most the app may ever be granted. */
	allowedScopes: text('allowed_scopes').notNull().default('[]'),
	official: integer('official', { mode: 'boolean' }).notNull().default(false),
	enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
	createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
	createdAt: text('created_at').notNull(),
});

/**
 * Scoped API tokens. `app_id` null = personal access token. Only the SHA-256
 * hash of the secret is stored; `prefix` is its first characters for display.
 */
export const apiTokens = sqliteTable(
	'api_tokens',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		appId: text('app_id').references(() => apiApps.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		prefix: text('prefix').notNull(),
		keyHash: text('key_hash').notNull().unique(),
		/** JSON ApiScope[]. */
		scopes: text('scopes').notNull().default('[]'),
		createdAt: text('created_at').notNull(),
		lastUsedAt: text('last_used_at'),
		lastUsedIp: text('last_used_ip'),
		expiresAt: text('expires_at'),
		revokedAt: text('revoked_at'),
	},
	(t) => ({ userIdx: index('api_tokens_user_idx').on(t.userId) }),
);

/** OAuth-style device-code pairing requests (TV apps). */
export const deviceCodes = sqliteTable('device_codes', {
	id: text('id').primaryKey(),
	deviceCodeHash: text('device_code_hash').notNull().unique(),
	userCode: text('user_code').notNull().unique(),
	appId: text('app_id')
		.notNull()
		.references(() => apiApps.id, { onDelete: 'cascade' }),
	scopes: text('scopes').notNull().default('[]'),
	deviceName: text('device_name'),
	/** pending | approved | denied | consumed */
	status: text('status').notNull().default('pending'),
	userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
	tokenId: text('token_id'),
	lastPolledAt: text('last_polled_at'),
	expiresAt: text('expires_at').notNull(),
	createdAt: text('created_at').notNull(),
});

export type ApiApp = typeof apiApps.$inferSelect;
export type ApiToken = typeof apiTokens.$inferSelect;
export type DeviceCode = typeof deviceCodes.$inferSelect;
