import { type Action, roleCan } from '@mu/shared';
import { computed, signal } from '@preact/signals';
import { route } from 'preact-router';
import { api } from '@/services/api';
import { wsService } from '@/services/websocket.service';
import { invalidateFavorites } from '@/state/favorites.state';
import { resetHistoryCache } from '@/state/history.state';
import { fetchUserSettings, userSettings } from '@/state/userSettings.state';
import { resetMovieSearchDefaults } from './movie-search-defaults.state';
import { resetRatingDisplay } from './ratingDisplay.state';

// ============================================
// Types
// ============================================

export type UserRole = 'admin' | 'contributor' | 'viewer';

export interface User {
	id: string;
	username: string;
	displayName?: string | null;
	email: string;
	role: UserRole;
	avatarUrl?: string;
	createdAt: string;
}

// ============================================
// Signals
// ============================================

export const currentUser = signal<User | null>(null);
export const isLoading = signal(true);
export const isSetupComplete = signal(true);
export const localBypass = signal(false);
export const isAuthenticated = computed(() => currentUser.value !== null);
export const isAdmin = computed(() => currentUser.value?.role === 'admin');
export const isContributor = computed(() => currentUser.value?.role === 'contributor');
export const isViewer = computed(() => currentUser.value?.role === 'viewer');

/**
 * Check whether the current user can perform `action`. Mirrors the
 * server-side PermissionsService via the shared `roleCan()` helper.
 */
export function can(action: Action): boolean {
	return roleCan(currentUser.value?.role, action);
}

/** True if `userId` is the current user. */
export function isSelf(userId: string): boolean {
	return currentUser.value?.id === userId;
}

// ============================================
// Actions
// ============================================

export async function login(username: string, password: string): Promise<void> {
	const response = await api.post<{ user: User; accessToken: string }>('/auth/login', {
		username,
		password,
	});

	localStorage.setItem('mu_token', response.accessToken);
	// The socket opened before login is anonymous — re-open it as this user so
	// invites + shared-session rooms work without a page reload.
	wsService.reconnect();
	// Drop any prior session's cached history before the new user's UI loads.
	resetHistoryCache();
	currentUser.value = response.user;
	await fetchUserSettings();
}

export async function logout(): Promise<void> {
	try {
		await api.post('/auth/logout');
	} catch {
		// Ignore logout errors
	} finally {
		localStorage.removeItem('mu_token');
		localStorage.removeItem('mu_player_state');
		localStorage.removeItem('mu_last_movie');
		localStorage.removeItem('mu_is_playing');
		// Drop the socket's user identity along with the token.
		wsService.reconnect();
		currentUser.value = null;
		userSettings.value = {};
		invalidateFavorites();
		resetHistoryCache();
		resetMovieSearchDefaults();
		resetRatingDisplay();
		route('/login');
	}
}

export async function checkAuth(): Promise<void> {
	isLoading.value = true;

	try {
		// Check if setup is complete and whether local bypass is enabled
		const status = await api.get<{ setupComplete: boolean; localBypass?: boolean }>(
			'/auth/status',
		);
		isSetupComplete.value = status.setupComplete;
		localBypass.value = status.localBypass === true;

		if (!isSetupComplete.value) {
			isLoading.value = false;
			return;
		}

		// When local bypass is enabled, the server auto-authenticates localhost
		// requests — call /auth/me directly even without a token
		if (localBypass.value) {
			try {
				const user = await api.get<User>('/auth/me');
				currentUser.value = user;
				await fetchUserSettings();
			} catch {
				// Local bypass failed (e.g. no admin user yet) — treat as unauthenticated
				currentUser.value = null;
			}
			isLoading.value = false;
			return;
		}

		// Check if user has a stored token
		const token = localStorage.getItem('mu_token');
		if (!token) {
			isLoading.value = false;
			return;
		}

		const user = await api.get<User>('/auth/me');
		currentUser.value = user;
		await fetchUserSettings();
	} catch {
		currentUser.value = null;
		localStorage.removeItem('mu_token');
	} finally {
		isLoading.value = false;
	}
}

/** Libraries chosen on the Setup page (feature flags + folders per kind). */
export interface SetupLibraries {
	enableMovies?: boolean;
	enableMusic?: boolean;
	musicPaths?: string[];
}

export async function setup(
	username: string,
	email: string | undefined,
	password: string,
	mediaPaths?: string[],
	libraries?: SetupLibraries,
): Promise<void> {
	const body: Record<string, unknown> = { username, password };
	if (email) body.email = email;
	if (mediaPaths?.length) body.mediaPaths = mediaPaths;
	if (libraries?.enableMovies !== undefined) body.enableMovies = libraries.enableMovies;
	if (libraries?.enableMusic !== undefined) body.enableMusic = libraries.enableMusic;
	if (libraries?.musicPaths?.length) body.musicPaths = libraries.musicPaths;

	const response = await api.post<{ user: User; accessToken: string }>('/auth/setup', body);

	if (response.accessToken) {
		localStorage.setItem('mu_token', response.accessToken);
		wsService.reconnect();
	}
	currentUser.value = response.user ?? (response as any);
	isSetupComplete.value = true;
	await fetchUserSettings();
}
