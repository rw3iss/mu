import type {
	ApiAppDto,
	ApiTokenDto,
	ConnectedAppDto,
	CreateApiTokenRequest,
	CreateApiTokenResponse,
	DeveloperPolicy,
	DeviceLookupResponse,
	HelpDoc,
	HelpDocSummary,
	UpsertApiAppRequest,
} from '@mu/shared';
import { api } from './api';

/** API tokens, connected apps, device pairing, admin app registry, help docs. */
export const developerService = {
	listTokens: () => api.get<ApiTokenDto[]>('/me/tokens'),
	createToken: (body: CreateApiTokenRequest) =>
		api.post<CreateApiTokenResponse>('/me/tokens', body),
	revokeToken: (id: string) => api.delete<{ ok: true }>(`/me/tokens/${encodeURIComponent(id)}`),
	listConnectedApps: () => api.get<ConnectedAppDto[]>('/me/apps'),
	disconnectApp: (appId: string) =>
		api.delete<{ ok: true }>(`/me/apps/${encodeURIComponent(appId)}`),

	lookupDevice: (userCode: string) =>
		api.get<DeviceLookupResponse>(`/apps/device/lookup/${encodeURIComponent(userCode)}`),
	approveDevice: (userCode: string, scopes?: string[]) =>
		api.post<{ ok: true }>('/apps/device/approve', { userCode, scopes }),
	denyDevice: (userCode: string) => api.post<{ ok: true }>('/apps/device/deny', { userCode }),

	listApps: () => api.get<ApiAppDto[]>('/admin/apps'),
	createApp: (body: UpsertApiAppRequest) => api.post<ApiAppDto>('/admin/apps', body),
	updateApp: (id: string, body: UpsertApiAppRequest) =>
		api.put<ApiAppDto>(`/admin/apps/${encodeURIComponent(id)}`, body),
	deleteApp: (id: string) => api.delete<{ ok: true }>(`/admin/apps/${encodeURIComponent(id)}`),
	listAllTokens: () => api.get<ApiTokenDto[]>('/admin/tokens'),
	adminRevokeToken: (id: string) =>
		api.delete<{ ok: true }>(`/admin/tokens/${encodeURIComponent(id)}`),
	getPolicy: () => api.get<DeveloperPolicy>('/admin/developer/policy'),
	setPolicy: (p: DeveloperPolicy) => api.put<DeveloperPolicy>('/admin/developer/policy', p),

	listHelp: () => api.get<HelpDocSummary[]>('/help'),
	getHelp: (slug: string) => api.get<HelpDoc>(`/help/${encodeURIComponent(slug)}`),
};
