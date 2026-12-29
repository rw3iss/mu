/**
 * Rating providers a user can show or hide on movie cards and the movie page.
 * `mu` is the internal average of member ratings (movies.mu_rating); the rest
 * are external scores, which the admin can switch off for everyone with the
 * system `rating.showExternalRatings` setting.
 */
export type RatingProviderId = 'mu' | 'imdb' | 'tmdb' | 'rt' | 'mc';

export interface RatingProviderInfo {
	id: RatingProviderId;
	label: string;
	description: string;
	external: boolean;
}

export const RATING_PROVIDERS: readonly RatingProviderInfo[] = [
	{
		id: 'mu',
		label: 'Mu',
		description: 'Average of member ratings on this server',
		external: false,
	},
	{ id: 'imdb', label: 'IMDb', description: 'IMDb user score', external: true },
	{ id: 'tmdb', label: 'TMDB', description: 'The Movie Database user score', external: true },
	{ id: 'rt', label: 'Rotten Tomatoes', description: 'Critics score (via OMDb)', external: true },
	{ id: 'mc', label: 'Metacritic', description: 'Metascore (via OMDb)', external: true },
];

export type RatingDisplayPrefs = Record<RatingProviderId, boolean>;

export const DEFAULT_RATING_DISPLAY: RatingDisplayPrefs = {
	mu: true,
	imdb: true,
	tmdb: true,
	rt: true,
	mc: true,
};

/** `GET /settings/rating-display`. */
export interface RatingDisplayResponse {
	/** System switch (admin): when false no external rating shows for anyone. */
	showExternalRatings: boolean;
	/** The current user's own toggles. */
	providers: RatingDisplayPrefs;
}

export function normalizeRatingDisplay(raw: unknown): RatingDisplayPrefs {
	const out: RatingDisplayPrefs = { ...DEFAULT_RATING_DISPLAY };
	if (raw && typeof raw === 'object') {
		for (const p of RATING_PROVIDERS) {
			const v = (raw as Record<string, unknown>)[p.id];
			if (typeof v === 'boolean') out[p.id] = v;
		}
	}
	return out;
}

/** One member's rating, for the movie page's "Mu ratings" list. */
export interface MemberRating {
	userId: string;
	username: string;
	displayName: string | null;
	avatarUrl: string | null;
	rating: number;
	/** Last time the rating was set (ISO). */
	ratedAt: string;
}
