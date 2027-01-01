import { resolveDisplayName } from '@mu/shared';
import { useCallback, useEffect, useState } from 'preact/hooks';
import { route } from 'preact-router';
import { jobAction, jobListAction } from '@/components/admin/JobBadge';
import { Button } from '@/components/common/Button';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Spinner } from '@/components/common/Spinner';
import { api } from '@/services/api';
import { groupsService } from '@/services/groups.service';
import { peopleService } from '@/services/people.service';
import type { ActiveSession, SessionHistoryEntry } from '@/services/stream.service';
import { streamService } from '@/services/stream.service';
import { type SubtitleBackfillStatus, subtitlesService } from '@/services/subtitles.service';
import { wsService } from '@/services/websocket.service';
import { musicEnabled } from '@/state/features.state';
import { fetchMovies } from '@/state/library.state';
import {
	notifyError,
	notifyInfo,
	notifySuccess,
	removeNotification,
} from '@/state/notifications.state';
import { formatBytes } from '@/utils/format-bytes';
import styles from './AdminDashboard.module.scss';

interface AdminDashboardProps {
	path?: string;
}

interface SystemInfo {
	version: string;
	uptime: number;
	totalMovies: number;
	totalUsers: number;
	diskUsage: { used: number; total: number };
}

export function AdminDashboard(_props: AdminDashboardProps) {
	const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
	const [activeSessions, setActiveSessions] = useState<ActiveSession[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [endingSessionId, setEndingSessionId] = useState<string | null>(null);
	const [endingAll, setEndingAll] = useState(false);
	const [generatingThumbnails, setGeneratingThumbnails] = useState(false);
	const [fixingThumbnails, setFixingThumbnails] = useState(false);
	const [showFixThumbnailsConfirm, setShowFixThumbnailsConfirm] = useState(false);
	const [generatingSprites, setGeneratingSprites] = useState(false);
	const [removingBroken, setRemovingBroken] = useState(false);
	const [groupingItems, setGroupingItems] = useState(false);
	const [sanitizingTitles, setSanitizingTitles] = useState(false);
	const [showSanitizeConfirm, setShowSanitizeConfirm] = useState(false);
	const [showRemoveBrokenConfirm, setShowRemoveBrokenConfirm] = useState(false);
	const [clearingWatched, setClearingWatched] = useState(false);
	const [showClearWatchedConfirm, setShowClearWatchedConfirm] = useState(false);
	const [convertingCache, setConvertingCache] = useState(false);
	const [showConvertCacheConfirm, setShowConvertCacheConfirm] = useState(false);
	const [cleaningSubtitles, setCleaningSubtitles] = useState(false);
	const [showCleanupSubtitlesConfirm, setShowCleanupSubtitlesConfirm] = useState(false);
	const [watchedMovieCount, setWatchedMovieCount] = useState(0);
	const [sessionHistory, setSessionHistory] = useState<SessionHistoryEntry[]>([]);
	const [clearingHistory, setClearingHistory] = useState(false);
	const [showClearHistoryConfirm, setShowClearHistoryConfirm] = useState(false);

	const [backfill, setBackfill] = useState<SubtitleBackfillStatus | null>(null);

	useEffect(() => {
		loadData();
		subtitlesService
			.backfillStatus()
			.then(setBackfill)
			.catch(() => {});
	}, []);

	async function loadData() {
		setIsLoading(true);
		try {
			const [info, sessions, history] = await Promise.allSettled([
				api.get<SystemInfo>('/admin/system'),
				streamService.getActiveSessions(),
				streamService.getSessionHistory(),
			]);

			if (info.status === 'fulfilled') setSystemInfo(info.value);
			if (sessions.status === 'fulfilled') setActiveSessions(sessions.value);
			if (history.status === 'fulfilled') setSessionHistory(history.value);

			api.get<{ count: number }>('/history/watched/count')
				.then((res) => setWatchedMovieCount(res.count))
				.catch(() => {});
		} catch (error) {
			console.error('Failed to load admin data:', error);
		} finally {
			setIsLoading(false);
		}
	}

	/**
	 * Generic confirm for the non-destructive Quick Actions.
	 *
	 * These used to fire on click with only a toast for feedback, which reads
	 * as "nothing happened" when the toast is missed or the job runs for
	 * minutes. Routing them through one dialog gives every action the same
	 * contract: confirm, then an immediate "started" notification. The
	 * destructive actions keep their own bespoke dialogs and warning copy.
	 */
	const [pendingAction, setPendingAction] = useState<{
		title: string;
		message: string;
		confirmLabel: string;
		started: string;
		run: () => void | Promise<void>;
	} | null>(null);

	const confirmThen = useCallback(
		(cfg: {
			title: string;
			message: string;
			confirmLabel: string;
			started: string;
			run: () => void | Promise<void>;
		}) =>
			() =>
				setPendingAction(cfg),
		[],
	);

	const handleScanLibrary = useCallback(async () => {
		const startedId = notifyInfo('Scanning library…', 0);
		try {
			const result = await api.post<{
				message: string;
				sourceCount: number;
				filesFound: number;
				filesAdded: number;
				filesUpdated: number;
				filesRemoved: number;
			}>('/sources/scan');
			removeNotification(startedId);
			const parts = [
				`${result.filesFound} file${result.filesFound === 1 ? '' : 's'} scanned`,
				`${result.filesAdded} added`,
			];
			if (result.filesUpdated > 0) parts.push(`${result.filesUpdated} updated`);
			if (result.filesRemoved > 0) parts.push(`${result.filesRemoved} removed`);
			notifySuccess(`Library scan complete: ${parts.join(', ')}.`);
			fetchMovies(1);
		} catch {
			removeNotification(startedId);
			notifyError('Failed to scan library');
		}
	}, []);

	const handleImdbSync = useCallback(async () => {
		try {
			const r = await api.post<{ jobId: string }>('/imdb-datasets/sync');
			notifyInfo(
				'IMDB dataset sync queued — it starts when no other jobs are running (5\u201310 min).',
				6000,
			);
			if (r.jobId) route(`/admin/jobs/${r.jobId}`);
		} catch {
			notifyError('Failed to queue the IMDB dataset sync.');
		}
	}, []);

	const handleRefreshMetadata = useCallback(async () => {
		const startedId = notifyInfo('Starting metadata refresh…', 0);
		try {
			const result = await api.post<{ message: string; movieCount: number }>(
				'/movies/refresh-all',
			);
			removeNotification(startedId);
			if (result.movieCount === 0) {
				notifySuccess('All movies already have metadata — nothing to refresh.');
				return;
			}
			notifySuccess(
				`Refreshing metadata for ${result.movieCount} movie${
					result.movieCount === 1 ? '' : 's'
				} in the background.`,
				undefined,
				[jobListAction('metadata')],
			);
		} catch {
			removeNotification(startedId);
			notifyError('Failed to start metadata refresh');
		}
	}, []);

	const handleFixMissingMetadata = useCallback(async () => {
		const startedId = notifyInfo('Scanning for movies with missing metadata…', 0);
		try {
			const result = await api.post<{ message: string; movieCount: number }>(
				'/movies/fix-missing-metadata',
			);
			removeNotification(startedId);
			if (result.movieCount === 0) {
				notifySuccess('No movies are missing metadata — nothing to fix.');
				return;
			}
			notifySuccess(
				`Fetching metadata for ${result.movieCount} movie${
					result.movieCount === 1 ? '' : 's'
				} with missing or incomplete data (queued as background jobs).`,
				undefined,
				[jobListAction('metadata')],
			);
		} catch {
			removeNotification(startedId);
			notifyError('Failed to start missing-metadata fetch');
		}
	}, []);

	const handleGenerateThumbnails = useCallback(async () => {
		setGeneratingThumbnails(true);
		const startedId = notifyInfo('Looking for movies without thumbnails…', 0);
		try {
			const result = await streamService.generateMissingThumbnails();
			removeNotification(startedId);
			if (result.movieCount === 0) {
				notifySuccess('All movies already have thumbnails.');
				return;
			}
			notifySuccess(
				`Enqueued thumbnail generation for ${result.movieCount} movie${
					result.movieCount === 1 ? '' : 's'
				}.`,
				undefined,
				[jobListAction('thumbnail')],
			);
		} catch {
			removeNotification(startedId);
			notifyError('Failed to start thumbnail generation');
		} finally {
			setGeneratingThumbnails(false);
		}
	}, []);

	const handleFixBrokenThumbnails = useCallback(async () => {
		setFixingThumbnails(true);
		const startedId = notifyInfo('Scanning for broken thumbnails…', 0);
		try {
			const result = await api.post<{ movieCount: number; message: string }>(
				'/admin/fix-broken-thumbnails',
			);
			removeNotification(startedId);
			if (result.movieCount === 0) {
				notifySuccess('No broken thumbnails found.');
				return;
			}
			notifySuccess(
				`Regenerating ${result.movieCount} broken thumbnail${
					result.movieCount === 1 ? '' : 's'
				}.`,
				undefined,
				[jobListAction('thumbnail')],
			);
		} catch {
			removeNotification(startedId);
			notifyError('Failed to fix broken thumbnails');
		} finally {
			setFixingThumbnails(false);
		}
	}, []);

	const handleRepairSeries = useCallback(async () => {
		try {
			const { jobId } = await groupsService.repairSeries();
			notifyInfo('Series repair started.', 6000, [jobAction(jobId)]);
		} catch {
			notifyError('Could not start the series repair.');
		}
	}, []);

	const handleRepairSubtitles = useCallback(async () => {
		try {
			const { jobId } = await subtitlesService.repairMissing(true);
			notifyInfo('Subtitle repair started.', 6000, [jobAction(jobId)]);
		} catch {
			notifyError('Could not start the subtitle repair.');
		}
	}, []);

	const handleResolvePeople = useCallback(async () => {
		try {
			const { jobId } = await peopleService.resolveMissing();
			notifyInfo('Resolving missing people info.', 6000, [jobAction(jobId)]);
		} catch {
			notifyError('Could not start the people lookup.');
		}
	}, []);

	const handleGroupSimilarItems = useCallback(async () => {
		setGroupingItems(true);
		let progressToastId: string | null = null;
		let cleanup: (() => void) | null = null;
		try {
			const queued = await groupsService.rebuild();
			progressToastId = notifyInfo(
				`Grouping started: analysing ${queued.totalMovies} movies… 0%`,
				/* persistent until we dismiss */ 0,
				[jobAction(queued.jobId)],
			);

			// Subscribe to the existing JOB_PROGRESS / COMPLETED / FAILED
			// WS channel; gate on jobId so other jobs don't update us.
			let lastPct = 0;
			const onProgress = (data: unknown) => {
				const d = data as { id?: string; progress?: number };
				if (d?.id !== queued.jobId) return;
				const pct = Math.max(0, Math.min(100, Math.round(d.progress ?? 0)));
				if (pct === lastPct) return;
				lastPct = pct;
				if (progressToastId) {
					// Replace by removing + re-adding under the same id is
					// awkward; cheap path is to remove + add a new one.
					removeNotification(progressToastId);
					progressToastId = notifyInfo(
						`Grouping: ${pct}% (${queued.totalMovies} movies)`,
						0,
						[jobAction(queued.jobId)],
					);
				}
			};
			const onComplete = (data: unknown) => {
				const d = data as {
					id?: string;
					result?: { scanned?: number; grouped?: number; pruned?: number };
				};
				if (d?.id !== queued.jobId) return;
				if (progressToastId) {
					removeNotification(progressToastId);
					progressToastId = null;
				}
				const r = d.result ?? {};
				const pruned = r.pruned ?? 0;
				const prunedNote = pruned > 0 ? `, pruned ${pruned} single-member group(s)` : '';
				notifySuccess(
					`Grouped ${r.grouped ?? 0} of ${r.scanned ?? 0} movies${prunedNote}.`,
					undefined,
					[jobAction(queued.jobId)],
				);
				cleanup?.();
				setGroupingItems(false);
			};
			const onFailed = (data: unknown) => {
				const d = data as { id?: string; error?: string };
				if (d?.id !== queued.jobId) return;
				if (progressToastId) {
					removeNotification(progressToastId);
					progressToastId = null;
				}
				notifyError(`Grouping failed: ${d.error ?? 'unknown error'}`);
				cleanup?.();
				setGroupingItems(false);
			};
			wsService.on('job:progress', onProgress);
			wsService.on('job:completed', onComplete);
			wsService.on('job:failed', onFailed);
			cleanup = () => {
				wsService.off('job:progress', onProgress);
				wsService.off('job:completed', onComplete);
				wsService.off('job:failed', onFailed);
			};
		} catch {
			if (progressToastId) removeNotification(progressToastId);
			notifyError('Failed to start grouping');
			setGroupingItems(false);
		}
	}, []);

	const handleCleanupSubtitles = useCallback(async () => {
		setCleaningSubtitles(true);
		// Every other Quick Action announces itself on start; this one only
		// reported its result, so a slow sweep looked like a dead button.
		const startedId = notifyInfo('Cleaning up unused subtitle files…', 0);
		try {
			const res = await subtitlesService.cleanupUnused();
			removeNotification(startedId);
			if (res.filesRemoved === 0) {
				notifySuccess('No unused subtitle files to clean up.');
			} else {
				notifySuccess(
					`Removed ${res.filesRemoved} unused subtitle file(s) across ${res.moviesTouched} movie(s).`,
				);
			}
		} catch {
			removeNotification(startedId);
			notifyError('Failed to clean up subtitles.');
		} finally {
			setCleaningSubtitles(false);
		}
	}, []);

	const handleConvertAndClearCache = useCallback(async () => {
		setConvertingCache(true);
		const startedId = notifyInfo('Scanning library for movies to convert…', 0);
		try {
			const res = await api.post<{ message: string; queued: number }>(
				'/sources/convert-and-clear-cache',
			);
			removeNotification(startedId);
			const total = res.queued;
			if (total === 0) {
				notifySuccess('Everything is already direct-play — nothing to convert.');
				setConvertingCache(false);
				return;
			}

			let done = 0;
			let failed = 0;
			let progressToastId: string | null = notifyInfo(`Converting to MP4: 0/${total}…`, 0, [
				jobListAction('convert-mp4'),
			]);
			let cleanup: (() => void) | null = null;

			const finalize = () => {
				if (progressToastId) {
					removeNotification(progressToastId);
					progressToastId = null;
				}
				const ok = done - failed;
				if (failed > 0) {
					notifyError(
						`Converted ${ok}/${total}; ${failed} failed. See the job queue.`,
						undefined,
						[jobListAction('convert-mp4')],
					);
				} else {
					notifySuccess(
						`Converted ${ok} movie${ok === 1 ? '' : 's'} to direct-play MP4 and cleared old caches.`,
					);
				}
				cleanup?.();
				setConvertingCache(false);
				fetchMovies(1);
			};

			const bump = (isFail: boolean) => {
				done++;
				if (isFail) failed++;
				if (progressToastId) {
					removeNotification(progressToastId);
					progressToastId = notifyInfo(`Converting to MP4: ${done}/${total}…`, 0, [
						jobListAction('convert-mp4'),
					]);
				}
				if (done >= total) finalize();
			};

			const onComplete = (data: unknown) => {
				if ((data as { type?: string })?.type === 'convert-mp4') bump(false);
			};
			const onFailed = (data: unknown) => {
				if ((data as { type?: string })?.type === 'convert-mp4') bump(true);
			};
			wsService.subscribe('job');
			wsService.on('job:completed', onComplete);
			wsService.on('job:failed', onFailed);
			cleanup = () => {
				wsService.off('job:completed', onComplete);
				wsService.off('job:failed', onFailed);
			};

			notifyInfo(`Queued ${total} movie${total === 1 ? '' : 's'} for conversion.`, 4000);
		} catch {
			removeNotification(startedId);
			notifyError('Failed to start conversion');
			setConvertingCache(false);
		}
	}, []);

	const handleSanitizeTitles = useCallback(async () => {
		setSanitizingTitles(true);
		const startedId = notifyInfo('Sanitising unmatched titles…', 0);
		try {
			const result = await api.post<{
				scanned: number;
				updated: number;
				sample: Array<{ from: string; to: string }>;
			}>('/admin/sanitize-titles');
			removeNotification(startedId);
			if (result.updated > 0) {
				notifySuccess(
					`Cleaned ${result.updated} of ${result.scanned} unmatched titles. Sample: ${result.sample
						.slice(0, 2)
						.map((s) => `"${s.from}" → "${s.to}"`)
						.join(', ')}`,
				);
			} else {
				notifySuccess(`No dirty titles found among ${result.scanned} unmatched movies.`);
			}
		} catch {
			removeNotification(startedId);
			notifyError('Title sanitisation failed');
		} finally {
			setSanitizingTitles(false);
		}
	}, []);

	const handleGenerateSprites = useCallback(async () => {
		setGeneratingSprites(true);
		const startedId = notifyInfo('Looking for movies without seek sprites…', 0);
		try {
			const result = await api.post<{ movieCount: number; message: string }>(
				'/admin/generate-sprites',
			);
			removeNotification(startedId);
			if (result.movieCount === 0) {
				notifySuccess('All movies already have sprite sheets.');
				return;
			}
			notifySuccess(
				`Enqueued sprite generation for ${result.movieCount} movie${
					result.movieCount === 1 ? '' : 's'
				}.`,
				undefined,
				[jobListAction('sprite-sheet')],
			);
		} catch {
			removeNotification(startedId);
			notifyError('Failed to start sprite generation');
		} finally {
			setGeneratingSprites(false);
		}
	}, []);

	const handleRemoveBroken = useCallback(async () => {
		setRemovingBroken(true);
		const startedId = notifyInfo('Scanning for broken movies…', 0);
		try {
			const result = await api.post<{ removedCount: number; message: string }>(
				'/admin/remove-broken-movies',
			);
			removeNotification(startedId);
			if (result.removedCount > 0) {
				notifySuccess(
					`Removed ${result.removedCount} broken movie${
						result.removedCount === 1 ? '' : 's'
					}.`,
				);
				fetchMovies(1);
			} else {
				notifySuccess('No broken movies found.');
			}
		} catch {
			removeNotification(startedId);
			notifyError('Failed to remove broken movies');
		} finally {
			setRemovingBroken(false);
		}
	}, []);

	const handleClearWatched = useCallback(async () => {
		setClearingWatched(true);
		const startedId = notifyInfo('Clearing watched history…', 0);
		try {
			const result = await api.delete<{ clearedCount: number }>('/history/watched');
			removeNotification(startedId);
			notifySuccess(
				`Cleared watched status for ${result.clearedCount} movie${
					result.clearedCount === 1 ? '' : 's'
				}.`,
			);
			setWatchedMovieCount(0);
			fetchMovies(1);
		} catch {
			removeNotification(startedId);
			notifyError('Failed to clear watched history');
		} finally {
			setClearingWatched(false);
		}
	}, []);

	const handleEndSession = useCallback(async (sessionId: string) => {
		setEndingSessionId(sessionId);
		try {
			await streamService.endSession(sessionId);
			setActiveSessions((prev) => prev.filter((s) => s.sessionId !== sessionId));
			notifySuccess('Session ended');
		} catch {
			notifyError('Failed to end session');
		} finally {
			setEndingSessionId(null);
		}
	}, []);

	const handleEndAllSessions = useCallback(async () => {
		setEndingAll(true);
		try {
			const result = await streamService.endAllSessions();
			setActiveSessions([]);
			notifySuccess(`Ended ${result.endedCount} session(s)`);
		} catch {
			notifyError('Failed to end sessions');
		} finally {
			setEndingAll(false);
		}
	}, []);

	const handleClearSessionHistory = useCallback(async () => {
		setClearingHistory(true);
		try {
			const result = await streamService.clearSessionHistory();
			setSessionHistory((prev) => prev.filter((s) => s.isActive));
			notifySuccess(
				`Cleared ${result.clearedCount} history entries (${result.preservedCount} active preserved)`,
			);
			fetchMovies(1);
		} catch {
			notifyError('Failed to clear session history');
		} finally {
			setClearingHistory(false);
		}
	}, []);

	if (isLoading) {
		return (
			<div class={styles.loading}>
				<Spinner size="lg" />
			</div>
		);
	}

	function formatUptime(seconds: number): string {
		const days = Math.floor(seconds / 86400);
		const hours = Math.floor((seconds % 86400) / 3600);
		const mins = Math.floor((seconds % 3600) / 60);
		return `${days}d ${hours}h ${mins}m`;
	}

	return (
		<div class={styles.admin}>
			<h1 class={styles.title}>Admin Dashboard</h1>

			{/* Stats Grid */}
			{systemInfo && (
				<div class={styles.statsGrid}>
					<div class={styles.statCard}>
						<span class={styles.statLabel}>Total Movies</span>
						<span class={styles.statValue}>{systemInfo.totalMovies}</span>
					</div>
					<div class={styles.statCard}>
						<span class={styles.statLabel}>Total Users</span>
						<span class={styles.statValue}>{systemInfo.totalUsers}</span>
					</div>
					<div class={styles.statCard}>
						<span class={styles.statLabel}>Active Streams</span>
						<span class={styles.statValue}>{activeSessions.length}</span>
					</div>
					<div class={styles.statCard}>
						<span class={styles.statLabel}>Uptime</span>
						<span class={styles.statValue}>{formatUptime(systemInfo.uptime)}</span>
					</div>
					<div class={styles.statCard}>
						<span class={styles.statLabel}>Disk Usage</span>
						<span class={styles.statValue}>
							{formatBytes(systemInfo.diskUsage.used)} /{' '}
							{formatBytes(systemInfo.diskUsage.total)}
						</span>
					</div>
					<div class={styles.statCard}>
						<span class={styles.statLabel}>Version</span>
						<span class={styles.statValue}>{systemInfo.version}</span>
					</div>
				</div>
			)}

			{/* Quick Actions — collapsed by default. Native <details>
			    gives accessible disclosure without manual state. */}
			<details class={styles.collapsibleSection}>
				<summary class={styles.collapsibleSummary}>
					<h2 class={styles.sectionTitle}>Quick Actions</h2>
					<a
						class={styles.sectionLink}
						href="/admin/jobs"
						onClick={(e) => {
							e.stopPropagation();
							e.preventDefault();
							route('/admin/jobs');
						}}
					>
						View all jobs →
					</a>
				</summary>
				<ul class={styles.actionList}>
					<ActionRow
						label="Scan Library"
						description="Index any new files in your configured media sources."
						onClick={confirmThen({
							title: 'Scan Library',
							message:
								'Walks every enabled media source and indexes new or changed files. Existing entries are updated, not replaced. Safe to re-run; on a large library it can take several minutes.',
							confirmLabel: 'Start Scan',
							started:
								'Library scan started — this can take several minutes on a large library.',
							run: handleScanLibrary,
						})}
					/>
					<ActionRow
						label="Refresh All Metadata"
						description="Re-fetch TMDB / OMDB metadata for every library movie."
						onClick={confirmThen({
							title: 'Refresh All Metadata',
							message:
								'Queues a metadata fetch for every movie that has no metadata row yet. Runs in the background as jobs; existing metadata is left alone.',
							confirmLabel: 'Refresh Metadata',
							started: 'Metadata refresh started — queuing background jobs.',
							run: handleRefreshMetadata,
						})}
					/>
					<ActionRow
						label="Fix Missing Metadata"
						description="Find only the movies with missing or incomplete metadata (no match, or blank overview / poster) and fetch it as rate-limited background jobs that retry on failure."
						onClick={confirmThen({
							title: 'Fix Missing Metadata',
							message:
								'Finds movies with no metadata, no TMDB/IMDB id, or a blank overview/poster, and queues one metadata job each. Rate-limited and retried automatically.',
							confirmLabel: 'Fix Missing',
							started: 'Scanning for movies with missing metadata…',
							run: handleFixMissingMetadata,
						})}
					/>
					<ActionRow
						label="Sync IMDB Datasets"
						description="Download the latest IMDB ratings + movie catalog (title.basics) for instant offline search. Runs as an idle-gated background job (~5–10 min)."
						onClick={confirmThen({
							title: 'Sync IMDB Datasets',
							message:
								'Downloads the IMDB bulk ratings and title datasets (~250MB) and refreshes the local copy that powers offline search. Idle-gated: it waits until no other jobs are running.',
							confirmLabel: 'Queue Sync',
							started: 'IMDB dataset sync queued.',
							run: handleImdbSync,
						})}
					/>
					<ActionRow
						label="Fetch Missing Thumbnails"
						description="Generate thumbnails for movies that don't have one yet."
						onClick={confirmThen({
							title: 'Fetch Missing Thumbnails',
							message:
								'Finds movies with no poster and fetches one from the metadata providers. Existing artwork is untouched.',
							confirmLabel: 'Fetch Thumbnails',
							started: 'Looking for movies without thumbnails…',
							run: handleGenerateThumbnails,
						})}
						loading={generatingThumbnails}
					/>
					<ActionRow
						label="Fix Broken Thumbnails"
						description="Re-generate thumbnails whose file is missing on disk."
						onClick={() => setShowFixThumbnailsConfirm(true)}
						loading={fixingThumbnails}
					/>
					<ActionRow
						label="Generate Seek Sprites"
						description="Create seek-bar preview sprite sheets for movies missing them."
						onClick={confirmThen({
							title: 'Generate Seek Sprites',
							message:
								'Builds the seek-preview sprite sheets used by the player scrubber for any movie missing them. Disk-heavy — it reads each file end to end, so expect it to run for a while.',
							confirmLabel: 'Generate Sprites',
							started:
								'Sprite generation started — this is disk-heavy and runs in the background.',
							run: handleGenerateSprites,
						})}
						loading={generatingSprites}
					/>
					<ActionRow
						label="Group Similar Items"
						description="Auto-group sequels, series, and TV episodes that share metadata."
						onClick={confirmThen({
							title: 'Group Similar Items',
							message:
								'Re-analyses the library and groups movies into collections and series. Existing groups are rebuilt from scratch; no files are modified.',
							confirmLabel: 'Group Items',
							started: 'Grouping started — analysing the library.',
							run: handleGroupSimilarItems,
						})}
						loading={groupingItems}
					/>
					<ActionRow
						label="Repair TV Series"
						description="Merge shows split under two names, fold duplicate episodes (two downloads of the same SxxEyy) into one entry with several versions, and fix shortened show names from TMDB."
						onClick={confirmThen({
							title: 'Repair TV Series',
							message:
								'Looks up every series on TMDB, merges duplicate shows and duplicate episodes, and fixes episode titles. Files on disk are not changed.',
							confirmLabel: 'Repair',
							started: 'Series repair started.',
							run: handleRepairSeries,
						})}
					/>
					<ActionRow
						label="Resolve Missing People"
						description="Find TMDB records for directors in your library that have none yet, and search again for people marked not found."
						onClick={confirmThen({
							title: 'Resolve Missing People',
							message:
								'Reads the TMDB credits of every movie whose director has no TMDB record, then searches again for people marked not found.',
							confirmLabel: 'Resolve',
							started: 'People lookup started.',
							run: handleResolvePeople,
						})}
					/>
					<ActionRow
						label="Sanitize Title Names"
						description="Clean up filenames for movies without remote metadata (strip codec / release-group / quality tags)."
						onClick={() => setShowSanitizeConfirm(true)}
						loading={sanitizingTitles}
					/>
					<ActionRow
						label="Remove Broken Movies"
						description="Delete library rows whose source file is missing on disk."
						onClick={() => setShowRemoveBrokenConfirm(true)}
						loading={removingBroken}
						danger
					/>
					<ActionRow
						label="Clear Watched History"
						description='Reset the "watched" flag for every movie. Resume positions are preserved.'
						onClick={() => setShowClearWatchedConfirm(true)}
						loading={clearingWatched}
						danger
					/>
					<ActionRow
						label="Convert and Clear Cache"
						description="Queue only the movies that still need conversion — anything already direct-play (H.264 or AV1 in MP4 with browser audio) is skipped, as is any file whose re-encode is predicted to grow it past the Re-encode Growth Limit. Eligible files become native direct-play MP4s (replacing originals) and their stale HLS/transcode caches are cleared, so they stop needing on-demand transcoding and audio effects work on them."
						onClick={() => setShowConvertCacheConfirm(true)}
						loading={convertingCache}
						danger
					/>
					<ActionRow
						label="Repair Missing Subtitles"
						description={`Remove subtitle tracks that point at streams a converted file no longer has, then download English subtitles for those movies (a few per day, as the provider quota allows).${
							backfill && (backfill.pendingCount > 0 || backfill.downloaded > 0)
								? ` Downloaded so far: ${backfill.downloaded}; waiting: ${backfill.pendingCount}${
										backfill.quotaResetAt
											? ` (next batch after ${new Date(backfill.quotaResetAt).toLocaleString()})`
											: ''
									}.`
								: ''
						}`}
						onClick={confirmThen({
							title: 'Repair Missing Subtitles',
							message:
								'Checks every movie whose subtitle list names embedded tracks, removes the ones the file no longer has, and queues an English subtitle download (OpenSubtitles) for each movie left without English. Downloads continue automatically each day until the list is done.',
							confirmLabel: 'Repair',
							started: 'Subtitle repair started.',
							run: handleRepairSubtitles,
						})}
					/>
					<ActionRow
						label="Clean Up Unused Subtitles"
						description="For every movie that has a default subtitle set, delete the other downloaded subtitle files left over from testing. Embedded tracks and the chosen default are kept."
						onClick={() => setShowCleanupSubtitlesConfirm(true)}
						loading={cleaningSubtitles}
						danger
					/>
				</ul>
				{musicEnabled.value && (
					<>
						<h3 class={styles.actionGroupTitle}>Music</h3>
						<ul class={styles.actionList}>
							{MUSIC_ACTIONS.map((a) => (
								<ActionRow
									key={a.path}
									label={a.label}
									description={a.description}
									onClick={confirmThen({
										title: a.label,
										message: a.message,
										confirmLabel: a.confirmLabel,
										started: a.started,
										run: () => runMusicAction(a),
									})}
								/>
							))}
						</ul>
					</>
				)}
				{/* One dialog serves every non-destructive Quick Action. Firing the
				    "started" toast here — rather than inside each handler — means
				    the user always gets immediate feedback on confirm, even for
				    actions whose request takes seconds to return. */}
				<ConfirmDialog
					isOpen={pendingAction !== null}
					onClose={() => setPendingAction(null)}
					onConfirm={() => {
						const action = pendingAction;
						setPendingAction(null);
						if (!action) return;
						notifyInfo(action.started, 6000);
						void action.run();
					}}
					title={pendingAction?.title ?? ''}
					message={pendingAction?.message ?? ''}
					confirmLabel={pendingAction?.confirmLabel ?? 'Run'}
					variant="primary"
				/>

				<ConfirmDialog
					isOpen={showSanitizeConfirm}
					onClose={() => setShowSanitizeConfirm(false)}
					onConfirm={handleSanitizeTitles}
					title="Sanitize Title Names"
					message="Goes through every movie that has NO remote (TMDB) metadata and rewrites its title using the filename — stripping quality, codec, release-group, year, and bracketed metadata. TV episodes keep their SxxExx marker. Movies with refreshed metadata are untouched. Safe to re-run."
					confirmLabel="Sanitize Titles"
					variant="primary"
				/>
				<ConfirmDialog
					isOpen={showFixThumbnailsConfirm}
					onClose={() => setShowFixThumbnailsConfirm(false)}
					onConfirm={handleFixBrokenThumbnails}
					title="Fix Broken Thumbnails"
					message="This will scan all movies for missing thumbnail files on disk and regenerate them. This may take a while for large libraries."
					confirmLabel="Fix Thumbnails"
					variant="primary"
				/>
				<ConfirmDialog
					isOpen={showRemoveBrokenConfirm}
					onClose={() => setShowRemoveBrokenConfirm(false)}
					onConfirm={handleRemoveBroken}
					title="Remove Broken Movies"
					message="This will scan all movies in the library and remove any whose source files are missing from disk. Related metadata, caches, and thumbnails will also be cleaned up. This cannot be undone."
					confirmLabel="Remove Broken Movies"
					variant="danger"
				/>
				<ConfirmDialog
					isOpen={showClearWatchedConfirm}
					onClose={() => setShowClearWatchedConfirm(false)}
					onConfirm={handleClearWatched}
					title="Clear Watched History"
					message={`This will reset the "watched" status for ${watchedMovieCount} movie(s). Resume positions will be preserved. This cannot be undone.`}
					confirmLabel="Clear Watched History"
					variant="danger"
				/>
				<ConfirmDialog
					isOpen={showCleanupSubtitlesConfirm}
					onClose={() => setShowCleanupSubtitlesConfirm(false)}
					onConfirm={handleCleanupSubtitles}
					title="Clean Up Unused Subtitles"
					message="For every movie where you've set a default subtitle, this deletes the OTHER downloaded subtitle files (the leftover candidates from 'Search Online' testing). Embedded subtitles and the chosen default are kept. This cannot be undone."
					confirmLabel="Clean Up Subtitles"
					variant="danger"
				/>
				<ConfirmDialog
					isOpen={showConvertCacheConfirm}
					onClose={() => setShowConvertCacheConfirm(false)}
					onConfirm={handleConvertAndClearCache}
					title="Convert and Clear Cache"
					message="Queues only the movies that still need converting. Already direct-play files (H.264 or AV1 in MP4 with browser-compatible audio) are skipped, files already queued or converting are skipped, and any file whose re-encode is predicted to exceed the Re-encode Growth Limit is left on on-demand HLS. Each eligible file becomes a native direct-play MP4; with 'Convert Original File' enabled (Settings → Playback → Encoding) the original is verified-then-replaced on disk — irreversible. Runs in the background and can take a long time on large libraries."
					confirmLabel="Convert"
					variant="danger"
				/>
			</details>

			{/* Active Sessions */}
			<section class={styles.section}>
				<div class={styles.sectionHeader}>
					<h2 class={styles.sectionTitle}>Active Sessions</h2>
					{activeSessions.length > 0 && (
						<Button
							variant="danger"
							size="sm"
							onClick={handleEndAllSessions}
							loading={endingAll}
						>
							End All Sessions
						</Button>
					)}
				</div>
				{activeSessions.length > 0 && (
					<p class={styles.endAllNote}>
						This will end all active sessions except your current one.
					</p>
				)}
				{activeSessions.length === 0 ? (
					<p class={styles.emptyText}>No active streams</p>
				) : (
					<div class={styles.sessionList}>
						{activeSessions.map((session) => (
							<div key={session.sessionId} class={styles.sessionItem}>
								<div class={styles.sessionInfo}>
									<span class={styles.sessionUser}>
										{resolveDisplayName(session) || 'Unknown'}
									</span>
									<span class={styles.sessionMovie}>
										{session.movieTitle || 'Unknown'}
									</span>
									{session.ipAddress && (
										<span class={styles.sessionIp} title="Originating IP">
											{session.ipAddress}
										</span>
									)}
								</div>
								<span class={styles.sessionTime}>
									Started {new Date(session.startedAt).toLocaleTimeString()}
								</span>
								<Button
									variant="danger"
									size="sm"
									onClick={() => handleEndSession(session.sessionId)}
									loading={endingSessionId === session.sessionId}
								>
									End
								</Button>
							</div>
						))}
					</div>
				)}
			</section>

			{/* Session History — collapsed by default */}
			<details class={styles.collapsibleSection}>
				<summary class={styles.collapsibleSummary}>
					<h2 class={styles.sectionTitle}>
						Session History{' '}
						<span class={styles.countBadge}>{sessionHistory.length}</span>
					</h2>
					{sessionHistory.length > 0 && (
						<Button
							variant="danger"
							size="sm"
							onClick={(e: any) => {
								e?.stopPropagation?.();
								setShowClearHistoryConfirm(true);
							}}
							loading={clearingHistory}
						>
							Clear History
						</Button>
					)}
				</summary>
				{sessionHistory.length === 0 ? (
					<p class={styles.emptyText}>No session history</p>
				) : (
					<div class={styles.historyList}>
						{sessionHistory.map((entry) => (
							<div
								key={entry.id}
								class={`${styles.historyItem} ${entry.isActive ? styles.historyActive : ''}`}
							>
								<div class={styles.sessionInfo}>
									<span class={styles.sessionUser}>
										{resolveDisplayName(entry) || 'Unknown user'}
									</span>
									<span class={styles.sessionMovie}>
										{entry.movieTitle || 'Unknown movie'}
										{entry.movieYear ? ` (${entry.movieYear})` : ''}
									</span>
								</div>
								<div class={styles.historyMeta}>
									{entry.completed && (
										<span class={styles.completedBadge}>Watched</span>
									)}
									{entry.durationWatchedSeconds != null &&
										entry.durationWatchedSeconds > 0 && (
											<span class={styles.historyDuration}>
												{Math.floor(entry.durationWatchedSeconds / 60)}m
												watched
											</span>
										)}
									{entry.isActive && (
										<span class={styles.activeBadge}>Active</span>
									)}
								</div>
								<span class={styles.sessionTime}>
									{new Date(entry.watchedAt).toLocaleDateString()}{' '}
									{new Date(entry.watchedAt).toLocaleTimeString([], {
										hour: '2-digit',
										minute: '2-digit',
									})}
								</span>
							</div>
						))}
					</div>
				)}
				<ConfirmDialog
					isOpen={showClearHistoryConfirm}
					onClose={() => setShowClearHistoryConfirm(false)}
					onConfirm={handleClearSessionHistory}
					title="Clear Session History"
					message={`This will clear ${sessionHistory.filter((s) => !s.isActive).length} history entries. Entries for currently active streams will be preserved. This will also reset "watched" status and resume positions for all cleared movies. This cannot be undone.`}
					confirmLabel="Clear History"
					variant="danger"
				/>
			</details>
		</div>
	);
}

interface MusicAction {
	path: string;
	label: string;
	description: string;
	message: string;
	confirmLabel: string;
	started: string;
	/** Result toast; `n` is the server's `count`. */
	done: (n: number) => string;
	/** Job type the action queues — adds a "View jobs" link to the toast. */
	jobType?: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Music quick actions — each POSTs `/music/admin/<path>` → `{ started, count }`. */
const MUSIC_ACTIONS: MusicAction[] = [
	{
		path: 'scan',
		label: 'Scan Music Library',
		description: 'Index new or changed files in every music folder.',
		message:
			'Walks every enabled music folder and imports new or changed audio files. Existing tracks are updated, not replaced.',
		confirmLabel: 'Start Scan',
		started: 'Music scan started.',
		done: (n) => `Music scan queued for ${plural(n, 'folder')}.`,
	},
	{
		path: 'refresh-metadata',
		label: 'Refresh Music Metadata',
		description: 'Match albums and artists against MusicBrainz.',
		message:
			'Queues a MusicBrainz match for every album that is not matched yet, plus artist info. Runs as rate-limited background jobs (1 request per second).',
		confirmLabel: 'Refresh Metadata',
		started: 'Music metadata refresh started.',
		done: (n) => `Queued metadata jobs for ${plural(n, 'album')}.`,
		jobType: 'music-metadata',
	},
	{
		path: 'fetch-art',
		label: 'Fetch Missing Album Art',
		description: 'Download covers from the Cover Art Archive for albums with no art.',
		message:
			'Looks up a front cover for every album without artwork. Embedded and folder art is never replaced.',
		confirmLabel: 'Fetch Art',
		started: 'Album art fetch started.',
		done: (n) => `Queued art lookups for ${plural(n, 'album')}.`,
	},
	{
		path: 'fetch-lyrics',
		label: 'Fetch Missing Lyrics',
		description: 'Look up lyrics on LRCLIB for tracks that have none.',
		message:
			'Queues a lyrics lookup for every track without lyrics. Lyrics you edited by hand are never overwritten.',
		confirmLabel: 'Fetch Lyrics',
		started: 'Lyrics fetch started.',
		done: (n) => `Queued lyrics lookups for ${plural(n, 'track')}.`,
		jobType: 'music-lyrics',
	},
	{
		path: 'reencode-unplayable',
		label: 'Re-encode Unplayable Music',
		description:
			'Make cached copies of formats browsers cannot play (AIFF, ALAC, APE, WavPack, DSD…), at the quality set in Settings → Music.',
		message:
			'Queues a transcode for every file in a format no browser plays — lossy AAC by default, FLAC only if allowed in Settings → Music. The original file is kept; the copy lives in the music cache.',
		confirmLabel: 'Re-encode',
		started: 'Music re-encode started.',
		done: (n) => `Queued ${plural(n, 'file')} for re-encoding.`,
		jobType: 'audio-transcode',
	},
	{
		path: 'clear-cache',
		label: 'Clear Music Transcode Cache',
		description: 'Delete cached transcoded copies. They rebuild on demand.',
		message:
			'Deletes every cached music transcode. Originals are not touched. Copies rebuild the next time a track is played at that quality.',
		confirmLabel: 'Clear Cache',
		started: 'Clearing the music transcode cache.',
		done: (n) => `Removed ${plural(n, 'cached file')}.`,
	},
];

async function runMusicAction(a: MusicAction): Promise<void> {
	try {
		const res = await api.post<{ started: boolean; count: number }>(`/music/admin/${a.path}`);
		const n = res?.count ?? 0;
		notifySuccess(
			a.done(n),
			undefined,
			a.jobType && n > 0 ? [jobListAction(a.jobType)] : undefined,
		);
	} catch {
		notifyError(`${a.label} failed.`);
	}
}

/** One row in the Quick Actions list — label left, description right,
 *  whole row clickable. Loading / danger states reuse the Button
 *  semantics inline so we don't need a separate component module. */
function ActionRow({
	label,
	description,
	onClick,
	loading,
	danger,
}: {
	label: string;
	description: string;
	onClick: () => void;
	loading?: boolean;
	danger?: boolean;
}) {
	return (
		<li class={styles.actionRow}>
			<button
				type="button"
				class={`${styles.actionRowBtn} ${danger ? styles.actionRowDanger : ''}`}
				onClick={onClick}
				disabled={loading}
			>
				<span class={styles.actionLabel}>
					{label}
					{loading ? ' …' : ''}
				</span>
				<span class={styles.actionDescription}>{description}</span>
			</button>
		</li>
	);
}
