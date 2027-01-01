/**
 * Result of `POST /library/upload/detect`: one row per video file in an
 * upload, saying whether the scan will index it and what it looks like.
 */
export interface UploadDetectedMovie {
	/** Path inside the upload, as the client will send it. */
	relativePath: string;
	/** Title / year parsed from the file name (what the importer will use). */
	title: string;
	year: number | null;
	/** File name looks like a TV episode (SxxEyy). */
	episode: boolean;
	/** False when the importer will skip the file (see `reason`). */
	willIndex: boolean;
	/** Why it won't be indexed: bonus material, or below the size floor. */
	reason?: 'extra' | 'size';
	/** Best TMDB match (movies only), for the placeholder card. */
	tmdbId?: number | null;
	matchedTitle?: string | null;
	matchedYear?: number | null;
	posterUrl?: string | null;
}

/** A finalized upload file still waiting for the scan (`GET /library/upload/pending`). */
export interface PendingUploadImport {
	uploadId: string;
	relativePath: string;
}

/**
 * `upload:imported` WS payload: an uploaded video file was imported (movieId
 * set) or the scan finished without indexing it (movieId null).
 */
export interface UploadImportedEvent {
	uploadId: string;
	relativePath: string;
	movieId: string | null;
}
