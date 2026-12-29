import { createReadStream, statSync } from 'node:fs';
import {
	Body,
	Controller,
	Delete,
	Get,
	Logger,
	NotFoundException,
	Param,
	Post,
	Query,
	Req,
	Res,
} from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { FastifyReply, FastifyRequest } from 'fastify';
import {
	isApiPrincipal,
	MediaTokenIssuer,
	propagateUrlCredential,
	withTokenParam,
} from '../common/api-access/index.js';
import { ApiScope } from '../common/decorators/api-scope.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { RequireAction } from '../common/decorators/require-action.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { GuidResolverService } from '../common/guid-resolver.service.js';
import { DatabaseService } from '../database/database.service.js';
import { movieFiles } from '../database/schema/index.js';
import { DirectPlayService } from './direct-play/direct-play.service.js';
import { MediaCacheService } from './media-cache/media-cache.service.js';
import { MemoryCacheService } from './memory-cache/memory-cache.service.js';
import { PlayDefaultsService } from './play-defaults/play-defaults.service.js';
import { StreamService } from './stream.service.js';
import { ChunkManagerService } from './transcoder/chunk-manager.service.js';
import { HlsGeneratorService } from './transcoder/hls-generator.service.js';
import { TranscodeDebuggerService } from './transcoder/transcode-debugger.service.js';
import { TranscoderService } from './transcoder/transcoder.service.js';

// API tokens need the `stream` scope for every playback route here (admin/
// media-edit routes still need their own scopes — see requiredScope).
@ApiScope('stream')
@Controller('stream')
export class StreamController {
	private readonly logger = new Logger(StreamController.name);

	constructor(
		private readonly streamService: StreamService,
		private readonly hlsGenerator: HlsGeneratorService,
		private readonly transcoderService: TranscoderService,
		private readonly chunkManager: ChunkManagerService,
		private readonly directPlayService: DirectPlayService,
		private readonly db: DatabaseService,
		private readonly transcodeDebugger: TranscodeDebuggerService,
		private readonly guidResolver: GuidResolverService,
		private readonly mediaCache: MediaCacheService,
		private readonly memoryCache: MemoryCacheService,
		private readonly playDefaults: PlayDefaultsService,
		private readonly mediaTokens: MediaTokenIssuer,
	) {}

	/** Admin: in-RAM file cache status + system memory (for Settings → Encoding). */
	@Roles('admin')
	@RequireAction('edit:app-settings')
	@Get('memory-cache/status')
	memoryCacheStatus() {
		return this.memoryCache.getStatus();
	}

	/**
	 * Get stream mode info for a movie (whether it needs transcoding, has cache, etc.).
	 * Used by the client to show indicators on movie cards.
	 */
	@RequireAction('view:library')
	@Get('info/:movieId')
	async getStreamInfo(@Param('movieId') movieId: string) {
		const info = await this.streamService.getMovieStreamInfo(movieId);
		if (!info) {
			throw new NotFoundException(`No available file for movie ${movieId}`);
		}
		return info;
	}

	/**
	 * Start a new streaming session for a movie.
	 */
	@RequireAction('view:library')
	@Get(':movieId/start')
	async startStream(
		@Param('movieId') movieId: string,
		@Query('quality') quality: string | undefined,
		@Query('audioTrack') audioTrack: string | undefined,
		@Query('subtitleTrack') subtitleTrack: string | undefined,
		@Query('hevc') hevc: string | undefined,
		@Query('av1') av1: string | undefined,
		@Query('direct') direct: string | undefined,
		@CurrentUser() user: any,
		@Req() req: any,
	) {
		// Honor reverse-proxy forwarded address when present so the
		// admin sees the real client, not the proxy. Fastify already
		// parses X-Forwarded-For into request.ip when trustProxy is on.
		const forwardedFor = req.headers?.['x-forwarded-for'] as string | undefined;
		const ipAddress =
			(forwardedFor ? forwardedFor.split(',')[0]?.trim() : undefined) ?? req.ip ?? undefined;
		const result = await this.streamService.startStream(movieId, user.sub ?? user.id, {
			quality,
			audioTrack: audioTrack ? parseInt(audioTrack, 10) : undefined,
			subtitleTrack: subtitleTrack ? parseInt(subtitleTrack, 10) : undefined,
			ipAddress,
			clientHevc: hevc === '1',
			clientAv1: av1 != null && /^(0|8|10)$/.test(av1) ? Number(av1) : undefined,
			noDirect: direct === '0',
		});
		// API-token callers get a short-lived, movie-scoped media token baked
		// into every URL, so header-less players work and the long-lived
		// token never lands in a URL.
		if (isApiPrincipal(user) && !user.mediaMovieId) {
			const mediaToken = this.mediaTokens.sign(req.server, user, movieId);
			return {
				...result,
				mediaToken,
				streamUrl: withTokenParam(result.streamUrl, mediaToken),
				subtitles: result.subtitles.map((t) => ({
					...t,
					url: withTokenParam(t.url, mediaToken),
				})),
			};
		}
		return result;
	}

	/**
	 * Check readiness of a streaming session (is transcoding done / first segment available?).
	 */
	@RequireAction('view:library')
	@Get(':sessionId/status')
	async getStatus(@Param('sessionId') sessionId: string, @Res() reply: FastifyReply) {
		const state = this.transcoderService.getTranscodeState(sessionId);

		if (state?.state === 'failed') {
			return reply.send({ state: 'failed', ready: false, error: state.error });
		}

		// Check chunk-based transcoding first
		const sessionInfo = this.streamService.getSessionInfo(sessionId);
		if (sessionInfo?.movieFileId) {
			const chunkMap = this.chunkManager.getChunkMap(
				sessionInfo.movieFileId,
				sessionInfo.quality || '1080p',
			);
			if (chunkMap) {
				// Chunked mode: ready when the first chunk is complete
				const firstChunkReady = chunkMap.chunks[0]?.status === 'complete';
				const progress = this.chunkManager.getProgress(
					sessionInfo.movieFileId,
					sessionInfo.quality || '1080p',
				);
				return reply.send({
					state: firstChunkReady ? 'running' : 'preparing',
					ready: firstChunkReady,
					progress: progress.percent,
				});
			}
		}

		// Fallback: check if the manifest and first segment exist on disk
		const dir = this.streamService.getSessionCacheDir(sessionId);
		const manifest = await this.hlsGenerator.getManifest(sessionId, dir);
		const firstSeg = await this.hlsGenerator.getSegmentPath(sessionId, 0, dir);
		const ready = manifest !== null && firstSeg !== null;

		return reply.send({
			state: state?.state || (ready ? 'completed' : 'preparing'),
			ready,
		});
	}

	/**
	 * Get the HLS manifest for an active transcoding session.
	 */
	@RequireAction('view:library')
	@Get(':sessionId/manifest.m3u8')
	async getManifest(
		@Param('sessionId') sessionId: string,
		@Req() req: any,
		@Res() reply: FastifyReply,
	) {
		const requestStart = Date.now();
		// Header-less players (native HLS, Roku, share links) fetch segments
		// from the manifest's URIs, so carry the caller's URL credential on.
		const propagate = (body: string | Buffer) =>
			propagateUrlCredential(String(body), req.query);

		const failed = this.failedSessionReply(sessionId, reply);
		if (failed) return failed;

		// Check for chunk-based virtual manifest first
		const sessionInfo = this.streamService.getSessionInfo(sessionId);
		if (sessionInfo?.movieFileId) {
			const virtualManifest = this.chunkManager.getVirtualManifest(
				sessionInfo.movieFileId,
				sessionInfo.quality || '1080p',
			);
			if (virtualManifest) {
				return reply
					.header('Content-Type', 'application/vnd.apple.mpegurl')
					.header('Cache-Control', 'no-cache')
					.send(Buffer.from(propagate(virtualManifest)));
			}
		}

		const dir = this.streamService.getSessionCacheDir(sessionId);
		const manifest = await this.hlsGenerator.getManifest(sessionId, dir);

		if (!manifest) {
			this.recordReply(sessionId, 'manifest', undefined, 503, requestStart);
			return reply
				.status(503)
				.header('Retry-After', '1')
				.send({ message: 'Manifest not yet available, transcoding in progress' });
		}

		this.recordReply(sessionId, 'manifest', undefined, 200, requestStart);
		return reply
			.header('Content-Type', 'application/vnd.apple.mpegurl')
			.header('Cache-Control', 'no-cache')
			.send(propagate(manifest));
	}

	/**
	 * Get a specific HLS segment for an active transcoding session.
	 */
	@RequireAction('view:library')
	@Get(':sessionId/:segmentFile')
	async getSegment(
		@Param('sessionId') sessionId: string,
		@Param('segmentFile') segmentFile: string,
		@Res() reply: FastifyReply,
	) {
		const requestStart = Date.now();

		// segmentFile is e.g. "segment_0000.ts"
		const match = segmentFile.match(/^segment_(\d+)\.ts$/);
		if (!match) {
			return reply.status(404).send({ message: 'Invalid segment path' });
		}

		const failed = this.failedSessionReply(sessionId, reply);
		if (failed) return failed;

		const segmentNumber = parseInt(match[1]!, 10);
		const dir = this.streamService.getSessionCacheDir(sessionId);
		const segmentPath = await this.hlsGenerator.getSegmentPath(sessionId, segmentNumber, dir);

		if (!segmentPath) {
			const sessionInfo = this.streamService.getSessionInfo(sessionId);

			// Check if this is a "complete" cache with missing segments (corruption)
			if (dir && sessionInfo?.movieFileId) {
				const hasCached = await this.transcoderService.hasCachedTranscode(
					sessionInfo.movieFileId,
					sessionInfo.quality || '1080p',
				);
				if (hasCached) {
					// Cache marked complete but segment is missing — corrupt cache
					this.logger.warn(
						`Corrupt cache: segment ${segmentNumber} missing from complete cache for ${this.guidResolver.resolve(sessionInfo.movieFileId)}. Clearing and restarting.`,
					);
					await this.transcoderService.clearCache(sessionInfo.movieFileId);
					this.recordReply(sessionId, 'segment', segmentNumber, 410, requestStart);
					return reply
						.status(410)
						.send({ message: 'Cache corrupted, please restart stream' });
				}
			}

			// Segment not cached — trigger on-demand chunk encoding if chunk system is active
			if (sessionInfo?.movieFileId) {
				const chunkMap = this.chunkManager.getChunkMap(
					sessionInfo.movieFileId,
					sessionInfo.quality || '1080p',
				);
				if (chunkMap) {
					// Reprioritize this segment and lookahead for immediate encoding
					const seekTime = segmentNumber * chunkMap.chunkDuration;
					this.chunkManager.reprioritizeForSeek(
						sessionInfo.movieFileId,
						sessionInfo.quality || '1080p',
						seekTime,
					);
				}
			}

			this.recordReply(sessionId, 'segment', segmentNumber, 503, requestStart);
			return reply
				.status(503)
				.header('Retry-After', '2')
				.send({ message: 'Segment not yet available, encoding triggered' });
		}

		const size = statSync(segmentPath).size;
		this.recordReply(sessionId, 'segment', segmentNumber, 200, requestStart);
		this.transcodeDebugger.recordSegmentReady(sessionId, segmentNumber, size);
		if (segmentNumber === 0) {
			this.transcodeDebugger.recordMilestone(sessionId, 'firstSegmentServed');
		}
		// Update session heartbeat — keeps session alive even if progress POSTs fail
		this.streamService.touchSession(sessionId);
		// Stream the segment from disk (page cache) instead of buffering it into
		// the Node heap — avoids per-request 2–5 MB allocations under concurrency.
		return reply
			.header('Content-Type', 'video/mp2t')
			.header('Content-Length', String(size))
			.header('Cache-Control', 'public, max-age=86400')
			.send(createReadStream(segmentPath));
	}

	/**
	 * Update playback progress for an active session.
	 */
	@RequireAction('view:library')
	@Post(':sessionId/progress')
	async updateProgress(
		@Param('sessionId') sessionId: string,
		@Body() body: { positionSeconds: number },
	) {
		await this.streamService.updateProgress(sessionId, body.positionSeconds);
		return { success: true };
	}

	/**
	 * Restart transcoding from a new position (seek).
	 * Stops the current FFmpeg process and starts a new one from the given time.
	 */
	@RequireAction('view:library')
	@Post(':sessionId/seek')
	async seekStream(
		@Param('sessionId') sessionId: string,
		@Body() body: { positionSeconds: number },
	) {
		await this.streamService.seekStream(sessionId, body.positionSeconds);
		return { success: true };
	}

	/**
	 * End a streaming session, stopping any active transcode and cleaning up resources.
	 */
	@RequireAction('view:library')
	@Delete(':sessionId')
	async endStream(@Param('sessionId') sessionId: string) {
		await this.streamService.endStream(sessionId);
		return { success: true };
	}

	/**
	 * Direct play / direct stream a file with HTTP range request support.
	 */
	@RequireAction('view:library')
	@Get('direct/:fileId')
	async directPlay(
		@Param('fileId') fileId: string,
		@Query('audio') audio: string | undefined,
		@Req() request: FastifyRequest,
		@Res() reply: FastifyReply,
	) {
		const fileRows = await this.db.db
			.select()
			.from(movieFiles)
			.where(eq(movieFiles.id, fileId));

		if (fileRows.length === 0) {
			throw new NotFoundException(`File ${fileId} not found`);
		}

		const file = fileRows[0]!;
		// Serving precedence:
		//   1. Cached direct copy (cache-mode conversion / 8-bit compat copy).
		//   2. NVMe hot-cache copy (staged source on the fast drive).
		//   3. The original file. In-place conversions update file.filePath
		//      directly, so this only matters for cache-mode.
		// An alternate-audio request serves its single-track variant (see
		// TranscoderService.getAudioVariantPath); falls through if it's gone.
		const audioIdx = audio != null ? Number.parseInt(audio, 10) : Number.NaN;
		const variant =
			Number.isInteger(audioIdx) && audioIdx > 0
				? this.transcoderService.getAudioVariantPath(file.id, audioIdx)
				: null;
		if (variant) {
			this.memoryCache.touch(variant);
			return this.directPlayService.serveFile(variant, request, reply);
		}
		// A cached direct copy wins over a hot copy of the source: it exists
		// because the source itself doesn't play (e.g. the 8-bit copy of a
		// 10-bit AV1 file), so serving the staged source would undo it.
		const cached = this.playDefaults.servedCopy(file) ?? this.mediaCache.getHotPath(file.id);
		const servePath = cached ?? file.filePath;
		// Keep the file being played resident in RAM (no-op unless the admin set
		// a memory-cache budget). Warms whichever copy we actually serve.
		this.memoryCache.touch(servePath);
		return this.directPlayService.serveFile(servePath, request, reply);
	}

	/**
	 * Download a movie's source file to the user's device. Streams the file
	 * straight off disk with HTTP range support (so browsers can resume a
	 * dropped download) and a friendly `Title (Year).<ext>` filename. Uses
	 * Node streams — never buffers the whole 1-10GB file into the heap — so it
	 * doesn't block the event loop or other disk readers.
	 */
	@RequireAction('view:library')
	@Get('download/:movieId')
	async download(
		@Param('movieId') movieId: string,
		@Req() request: FastifyRequest,
		@Res() reply: FastifyReply,
	) {
		const target = await this.streamService.getDownloadTarget(movieId);
		if (!target) {
			throw new NotFoundException(`No downloadable file for movie ${movieId}`);
		}
		return this.directPlayService.serveFile(target.filePath, request, reply, {
			downloadName: target.downloadName,
		});
	}

	/**
	 * Heartbeat endpoint — keeps session alive during pause.
	 */
	@RequireAction('view:library')
	@Post(':sessionId/heartbeat')
	heartbeat(@Param('sessionId') sessionId: string) {
		this.streamService.touchSession(sessionId);
		return { ok: true };
	}

	/**
	 * List all active streaming sessions (admin endpoint).
	 */
	@RequireAction('admin:server')
	@Get('sessions')
	async getActiveSessions() {
		return this.streamService.getActiveSessions();
	}

	/**
	 * Delete a cached transcode for a specific movie file + quality.
	 */
	@Delete('cache/:movieId/:quality')
	@Roles('admin')
	@RequireAction('admin:server')
	async deleteCachedVersion(
		@Param('movieId') movieId: string,
		@Param('quality') quality: string,
	) {
		// Find the movie file for this movie
		const file = this.db.db
			.select()
			.from(movieFiles)
			.where(eq(movieFiles.movieId, movieId))
			.get();

		if (!file) throw new NotFoundException('Movie file not found');

		await this.transcoderService.clearCacheQuality(file.id, quality);
		this.logger.log(
			`Deleted cached version ${quality} for ${this.guidResolver.resolve(movieId)}`,
		);
		return { success: true };
	}

	// ── Private helpers ──────────────────────────────────────────────

	/**
	 * Shared early-return for manifest/segment handlers: if the transcoder
	 * has marked this session as failed, send a 500 with the recorded
	 * error and stop. Returns the reply when failed, null when the caller
	 * should continue normal processing.
	 */
	private failedSessionReply(sessionId: string, reply: FastifyReply): FastifyReply | null {
		const state = this.transcoderService.getTranscodeState(sessionId);
		if (state?.state === 'failed') {
			this.logger.error(
				`Stream session ${this.guidResolver.resolve(sessionId)} failed: ${state.error}`,
			);
			return reply.status(500).send({ message: `Transcoding failed: ${state.error}` });
		}
		return null;
	}

	/**
	 * Shorthand for the 5-arg `transcodeDebugger.recordClientRequest`
	 * call repeated 6× in this controller — handles the `Date.now() - startMs`
	 * elapsed-time math so callers just pass the start timestamp.
	 */
	private recordReply(
		sessionId: string,
		kind: 'manifest' | 'segment',
		segNum: number | undefined,
		status: number,
		startMs: number,
	): void {
		this.transcodeDebugger.recordClientRequest(
			sessionId,
			kind,
			segNum,
			status,
			Date.now() - startMs,
		);
	}
}
