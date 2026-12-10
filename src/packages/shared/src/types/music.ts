import type { EntityRef } from './media.js';

/** Audio streaming quality profiles. See docs/music-support-plan.md §5.4. */
export type AudioQuality = 'original' | 'lossless' | 'max' | 'high' | 'normal' | 'low';
export const AUDIO_QUALITIES: readonly AudioQuality[] = [
	'original',
	'lossless',
	'max',
	'high',
	'normal',
	'low',
];

/** Encoding used for the `max` quality. */
export type MaxFormat = 'aac' | 'mp3-v0';
/** Qualities a transcode can target (everything but `original`). */
export type TranscodeProfile = Exclude<AudioQuality, 'original'>;

/** Approximate size of a lossy stream, in MB per minute. */
export const mbPerMinute = (kbps: number) => (kbps * 60) / 8 / 1000;

/** Qualities offered to users: `lossless` only when the admin allows FLAC. */
export function availableQualities(s: { allowLossless: boolean }): AudioQuality[] {
	return AUDIO_QUALITIES.filter((q) => q !== 'lossless' || s.allowLossless);
}

/** Short spec for a quality under the server's settings, e.g. "AAC/Opus 192 kbps · ~1.4 MB/min". */
export function qualitySpec(
	q: AudioQuality,
	s: Pick<MusicSettings, 'bitrates' | 'allowLossless' | 'fallbackProfile' | 'maxFormat'>,
): string {
	if (q === 'lossless') return 'FLAC, source sample rate · ~5–6 MB/min (more for hi-res)';
	if (q === 'original') {
		const fb = s.fallbackProfile === 'lossless' && !s.allowLossless ? 'high' : s.fallbackProfile;
		const hiRes = s.allowLossless ? '; hi-res → FLAC' : '';
		return `file as stored; other formats → ${fb === 'lossless' ? 'FLAC' : shortSpec(fb, s)}${hiRes}`;
	}
	if (q === 'max' && s.maxFormat === 'mp3-v0') return 'MP3 V0 VBR ~245 kbps · ~1.8 MB/min';
	const kbps = s.bitrates[q];
	const codec = q === 'max' ? 'AAC' : 'AAC/Opus';
	return `${codec} ${kbps} kbps · ~${mbPerMinute(kbps).toFixed(1)} MB/min`;
}

function shortSpec(
	q: Exclude<AudioQuality, 'original' | 'lossless'>,
	s: Pick<MusicSettings, 'bitrates' | 'maxFormat'>,
): string {
	if (q === 'max' && s.maxFormat === 'mp3-v0') return 'MP3 V0';
	return `AAC ${s.bitrates[q]} kbps`;
}

/** Ordered best → worst, for "cap at admin maximum" comparisons. */
export function audioQualityRank(p: AudioQuality): number {
	return AUDIO_QUALITIES.indexOf(p);
}

export type ReplayGainMode = 'off' | 'track' | 'album';
export type RepeatMode = 'off' | 'all' | 'one';

export interface ArtistSummary {
	id: string;
	name: string;
	imageUrl: string | null;
	albumCount?: number;
	trackCount?: number;
}

export interface AlbumSummary {
	id: string;
	title: string;
	artistCredit: string | null;
	artists: { id: string; name: string }[];
	year: number | null;
	primaryType: string | null;
	artUrl: string | null;
	trackCount: number;
	totalSeconds: number;
	ratingAvg: number | null;
	addedAt: string;
}

export interface TrackFileInfo {
	id: string;
	container: string | null;
	codec: string | null;
	bitrate: number | null;
	sampleRate: number | null;
	bitDepth: number | null;
	channels: number | null;
	lossless: boolean;
	fileSize: number | null;
	fileName: string;
}

export interface TrackSummary {
	id: string;
	title: string;
	albumId: string;
	albumTitle: string;
	artistCredit: string | null;
	/** `imageUrl` is the artist's picture (list endpoints fill it; may be absent elsewhere). */
	artists: { id: string; name: string; role: string; imageUrl?: string | null }[];
	discNo: number;
	trackNo: number | null;
	durationSeconds: number | null;
	artUrl: string | null;
	ratingAvg: number | null;
	userRating?: number | null;
	playCount: number;
}

export interface ArtistDetail extends ArtistSummary {
	sortName: string;
	type: string | null;
	country: string | null;
	beginYear: number | null;
	endYear: number | null;
	disambiguation: string | null;
	bio: string | null;
	genres: string[];
	mbid: string | null;
	albums: AlbumSummary[];
	appearsOn: AlbumSummary[];
	popularTracks: TrackSummary[];
	userRating?: number | null;
}

export interface AlbumDetail extends AlbumSummary {
	mbidReleaseGroup: string | null;
	secondaryTypes: string[];
	isCompilation: boolean;
	originalYear: number | null;
	genres: string[];
	label: string | null;
	releases: {
		id: string;
		label: string | null;
		country: string | null;
		releaseDate: string | null;
		mediaFormat: string | null;
	}[];
	tracks: TrackSummary[];
	userRating?: number | null;
}

export interface TrackDetail extends TrackSummary {
	mbidRecording: string | null;
	isrc: string | null;
	files: TrackFileInfo[];
	lyrics: { plain: string | null; syncedLrc: string | null; source: string | null } | null;
	appearsOn: AlbumSummary[];
	credits: { artistId: string; name: string; role: string }[];
}

/** Admin music settings blob (app setting key `music`). */
export interface MusicSettings {
	minDurationSeconds: number;
	grouping: 'tags' | 'folder' | 'tags+folder';
	artPreference: ('embedded' | 'folder' | 'coverartarchive')[];
	defaultProfile: AudioQuality;
	maxProfile: AudioQuality;
	/**
	 * Allow FLAC (lossless) transcodes. Off by default: FLAC copies are large
	 * (~5–6 MB/min), so formats no browser plays go to `fallbackProfile` (lossy
	 * AAC) instead, and the `lossless` quality is hidden. FLAC sources still
	 * play as FLAC under `original`.
	 */
	allowLossless: boolean;
	/** What unplayable formats (AIFF, ALAC, WMA, APE, DSD…) are transcoded to. */
	fallbackProfile: TranscodeProfile;
	transcodeUnplayableAtIngest: boolean;
	flacCompressionLevel: number;
	bitrates: { max: number; high: number; normal: number; low: number };
	/** Encoding of the `max` quality: AAC at `bitrates.max`, or MP3 V0 VBR. */
	maxFormat: MaxFormat;
	maxConcurrentJobs: number;
	transcodeCacheMaxGb: number;
	onDemandMaxSeconds: number;
	replayGain: ReplayGainMode;
	gapless: boolean;
	crossfadeSeconds: number;
	resumeAfterVideo: boolean;
	offline: {
		allowDownloads: boolean;
		downloadProfile: AudioQuality;
		maxOfflineGbPerDevice: number;
		roles: ('admin' | 'contributor' | 'viewer')[];
	};
	fetchLyrics: boolean;
	waveforms: boolean;
}

export const DEFAULT_MUSIC_SETTINGS: MusicSettings = {
	minDurationSeconds: 5,
	grouping: 'tags+folder',
	artPreference: ['embedded', 'folder', 'coverartarchive'],
	defaultProfile: 'original',
	maxProfile: 'original',
	allowLossless: false,
	fallbackProfile: 'high',
	transcodeUnplayableAtIngest: true,
	flacCompressionLevel: 5,
	bitrates: { max: 320, high: 192, normal: 128, low: 96 },
	maxFormat: 'aac',
	maxConcurrentJobs: 2,
	transcodeCacheMaxGb: 20,
	onDemandMaxSeconds: 1200,
	replayGain: 'off',
	gapless: true,
	crossfadeSeconds: 0,
	resumeAfterVideo: true,
	offline: {
		allowDownloads: true,
		downloadProfile: 'high',
		maxOfflineGbPerDevice: 10,
		roles: ['admin', 'contributor', 'viewer'],
	},
	fetchLyrics: true,
	waveforms: true,
};

/** Precomputed peaks for the waveform seek bar (normalised 0..1). */
export interface WaveformData {
	trackFileId: string;
	samplesPerSecond: number;
	peaks: number[];
}

/** Stream session for audio, returned by GET /music/stream/:trackId/start. */
export interface AudioStreamSession {
	sessionId: string;
	ref: EntityRef;
	trackFileId: string;
	streamUrl: string;
	profile: AudioQuality;
	/** True when the bytes are the untouched original file. */
	original: boolean;
	codec: string | null;
	durationSeconds: number | null;
	startPosition: number;
	replayGainTrack: number | null;
	replayGainAlbum: number | null;
	waveformUrl: string | null;
	/** What is actually sent: sample rate (Hz), bit depth (lossless only), bitrate. */
	sampleRate: number | null;
	bitDepth: number | null;
	bitrateKbps: number | null;
}

/** One MusicBrainz release offered as an album match (score 0..1). */
export interface MusicMatchCandidate {
	releaseMbid: string;
	releaseGroupMbid: string | null;
	title: string;
	artistCredit: string | null;
	year: number | null;
	trackCount: number | null;
	country: string | null;
	format: string | null;
	status: string | null;
	primaryType: string | null;
	secondaryTypes: string[];
	score: number;
}

/**
 * matched    — album has a release-group MBID (auto or manual).
 * candidates — searched, nothing confident enough; pick one manually.
 * none       — searched, MusicBrainz returned nothing usable.
 * unsearched — no metadata job has run for this album yet.
 */
export type AlbumMatchStatus = 'matched' | 'candidates' | 'none' | 'unsearched';

/** GET /music/albums/:id/match-candidates and POST /music/albums/:id/match. */
export interface AlbumMatchState {
	albumId: string;
	status: AlbumMatchStatus;
	releaseGroupMbid: string | null;
	releaseMbid: string | null;
	candidates: MusicMatchCandidate[];
	searchedAt: string | null;
}

/** Response of every POST /music/admin/* quick action. */
export interface MusicAdminActionResult {
	started: boolean;
	count: number;
}

/** Payload of `WsEvent.MUSIC_LIBRARY_CHANGED`. `all` = refresh everything. */
export interface MusicLibraryChange {
	all: boolean;
	albumIds: string[];
	artistIds: string[];
}

/** What a public music share link plays. `queue` is a snapshot of track ids. */
export type MusicShareKind = 'track' | 'album' | 'playlist' | 'queue';

/** A share link as listed to its owner. */
export interface MusicShareInfo {
	token: string;
	kind: MusicShareKind;
	title: string;
	/** Client path, e.g. `/listen/<token>`. */
	path: string;
	createdAt: string;
	/** ISO time, or null when links never expire. */
	expiresAt: string | null;
}

/** What `/listen/:token` loads: the shared tracks with public art URLs. */
export interface MusicSharePayload {
	token: string;
	kind: MusicShareKind;
	title: string;
	subtitle: string | null;
	artUrl: string | null;
	tracks: TrackSummary[];
	expiresAt: string | null;
}
