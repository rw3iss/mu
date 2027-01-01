import type { LibraryStats } from '@mu/shared';
import { api } from './api';

export const libraryStatsService = {
	/** Library breakdown (cached on the server). */
	get(): Promise<LibraryStats> {
		return api.get<LibraryStats>('/library/stats');
	},
};
