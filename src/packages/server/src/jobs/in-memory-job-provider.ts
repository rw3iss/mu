import { DEFAULT_MUSIC_SETTINGS, type FeatureName, nowISO, WsEvent } from '@mu/shared';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AsyncTask, SimpleIntervalJob, ToadScheduler } from 'toad-scheduler';
import { DatabaseService } from '../database/database.service.js';
import { jobHistory } from '../database/schema/index.js';
import { EventsService } from '../events/events.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type {
	JobDescriptor,
	JobHandler,
	JobHelpers,
	JobRecord,
	ScheduledJobOptions,
} from './job.interface.js';
import { JobManagerService } from './job-manager.service.js';
import { type JobTypeRegistry, jobTypeRegistry } from './job-type-registry.js';

/**
 * Single-process, in-memory implementation of `JobManagerService`.
 * Default backend — used unless `jobs.backend: bullmq` is set in
 * config.yml. Priority queue + toad-scheduler, no external deps.
 *
 * Trade-offs vs BullMQ:
 *   - State lives only in memory; pending/running jobs are lost on
 *     restart (marked `failed` in `job_history` on graceful shutdown).
 *   - Single worker process; can't scale horizontally.
 *   - Simpler ops, zero infra, ideal for the standard self-hosted
 *     single-server install.
 */
@Injectable()
export class InMemoryJobProvider extends JobManagerService implements OnModuleDestroy {
	private readonly logger = new Logger('InMemoryJobProvider');

	/** Handler registry: type → handler function */
	private readonly handlers = new Map<string, JobHandler>();

	/** All known jobs (in-memory) */
	private readonly jobs = new Map<string, JobRecord>();

	/** Pending queue sorted by priority */
	private readonly queue: string[] = [];

	/** Currently running job ids */
	private readonly running = new Set<string>();

	/** Cleanup callbacks for running jobs (e.g. kill FFmpeg) */
	private readonly onCancelCallbacks = new Map<string, () => void>();

	/** Max concurrent jobs (default 2 to avoid saturating the system) */
	private maxConcurrency = 2;

	/**
	 * Per-type scheduling metadata (io-heavy / encode / owning feature) comes
	 * from the JobTypeRegistry — see job-type-registry.ts. Io-heavy types read
	 * an entire media file off disk; running several at once thrashes the
	 * media drive and starves playback, so they get their own, much lower
	 * concurrency cap (`encoding.maxConcurrentIoJobs`, default 1) on TOP of
	 * the global one. Light jobs (metadata, scan, cleanup) are unaffected.
	 */
	private readonly registry: JobTypeRegistry = jobTypeRegistry;

	/** Default heavy-I/O concurrency when the setting is unset — serialize. */
	private maxIoConcurrency = 1;

	/** Set on shutdown so a job finishing after the DB closes can't re-enter the queue. */
	private stopped = false;

	/** Callback to get untranscoded movie IDs (registered by LibraryJobsService) */
	private untranscodedMovieIdsFn: (() => string[]) | null = null;

	/** Scheduled recurring jobs */
	private readonly scheduler = new ToadScheduler();
	private readonly scheduledJobs = new Map<string, SimpleIntervalJob>();

	constructor(
		private readonly events: EventsService,
		private readonly settings: SettingsService,
		private readonly database: DatabaseService,
	) {
		super();
	}

	// ===========================================================
	// Handler Registration (used by other services)
	// ===========================================================

	/**
	 * Register a handler for a job type. Only one handler per type.
	 */
	/**
	 * Register a callback that returns untranscoded movie IDs.
	 */
	registerUntranscodedMovieIdsFn(fn: () => string[]): void {
		this.untranscodedMovieIdsFn = fn;
	}

	/**
	 * Get movie IDs that need transcoding (via registered callback).
	 */
	getUntranscodedMovieIds(): string[] {
		return this.untranscodedMovieIdsFn?.() ?? [];
	}

	registerHandler(type: string, handler: JobHandler): void {
		if (this.handlers.has(type)) {
			this.logger.warn(`Overwriting handler for job type "${type}"`);
		}
		this.handlers.set(type, handler);
		this.logger.log(`Handler registered for job type: ${type}`);
	}

	// ===========================================================
	// One-off Jobs
	// ===========================================================

	/**
	 * Enqueue a one-off job. Returns the job id.
	 */
	enqueue(descriptor: JobDescriptor): string {
		const id = crypto.randomUUID();
		const now = nowISO();

		const job: JobRecord = {
			id,
			type: descriptor.type,
			label: descriptor.label ?? descriptor.type,
			status: 'pending',
			payload: descriptor.payload ?? {},
			priority: descriptor.priority ?? 10,
			idleOnly: descriptor.idleOnly,
			details: descriptor.details,
			feature: this.registry.featureOf(descriptor.type),
			createdAt: now,
		};

		this.jobs.set(id, job);

		// Insert into queue maintaining priority order (lower number = first)
		const insertIdx = this.queue.findIndex((qId) => {
			const qJob = this.jobs.get(qId);
			return qJob && qJob.priority > job.priority;
		});
		if (insertIdx === -1) {
			this.queue.push(id);
		} else {
			this.queue.splice(insertIdx, 0, id);
		}

		this.logger.debug(`Job enqueued: [${job.type}] ${job.label} (${id})`);
		this.emitJobEvent(WsEvent.JOB_QUEUED, job);
		this.processQueue();
		return id;
	}

	/**
	 * Get a job by id.
	 */
	getJob(id: string): JobRecord | undefined {
		return this.jobs.get(id);
	}

	/**
	 * List all jobs, optionally filtered by type and/or status.
	 */
	listJobs(filter?: { type?: string; status?: string }): JobRecord[] {
		let result = Array.from(this.jobs.values());
		if (filter?.type) {
			result = result.filter((j) => j.type === filter.type);
		}
		if (filter?.status) {
			result = result.filter((j) => j.status === filter.status);
		}
		// Most recent first
		return result.sort(
			(a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
		);
	}

	/**
	 * Move a pending job to the front of the queue (highest priority).
	 * If another job is running, it continues — this just ensures the
	 * prioritized job runs next.
	 */
	prioritize(id: string): boolean {
		const job = this.jobs.get(id);
		if (!job || job.status !== 'pending') return false;

		// Remove from current queue position
		const idx = this.queue.indexOf(id);
		if (idx !== -1) this.queue.splice(idx, 1);

		// Set priority to 1 (highest) and insert at front
		job.priority = 1;
		this.queue.unshift(id);

		this.logger.log(`Job prioritized: [${job.type}] ${job.label}`);
		this.emitJobEvent(WsEvent.JOB_PROGRESS, job);
		return true;
	}

	/**
	 * Register a cleanup callback for a running job (e.g. to kill an FFmpeg process).
	 */
	setOnCancel(jobId: string, callback: () => void): void {
		this.onCancelCallbacks.set(jobId, callback);
	}

	/**
	 * Cancel a pending or running job.
	 * For running jobs, calls the onCancel callback if registered.
	 */
	cancel(id: string): boolean {
		const job = this.jobs.get(id);
		if (!job) return false;

		if (job.status === 'pending') {
			const idx = this.queue.indexOf(id);
			if (idx !== -1) this.queue.splice(idx, 1);
		} else if (job.status === 'running') {
			const callback = this.onCancelCallbacks.get(id);
			if (callback) {
				try {
					callback();
				} catch (err: any) {
					this.logger.warn(`onCancel callback error for job ${id}: ${err.message}`);
				}
				this.onCancelCallbacks.delete(id);
			}
			this.running.delete(id);
		} else {
			return false;
		}

		job.status = 'failed';
		job.error = 'Cancelled';
		job.completedAt = nowISO();
		this.emitJobEvent(WsEvent.JOB_FAILED, job);
		this.processQueue();
		return true;
	}

	/**
	 * Pause a running job. Stops the process but keeps the job record.
	 */
	pause(id: string): boolean {
		const job = this.jobs.get(id);
		if (!job || job.status !== 'running') return false;

		const callback = this.onCancelCallbacks.get(id);
		if (callback) {
			try {
				callback();
			} catch {}
			this.onCancelCallbacks.delete(id);
		}
		this.running.delete(id);
		job.status = 'paused';
		this.emitJobEvent(WsEvent.JOB_PROGRESS, job);
		this.logger.log(`Job paused: [${job.type}] ${job.label}`);
		this.processQueue();
		return true;
	}

	/**
	 * Resume a paused job.
	 */
	resume(id: string): boolean {
		const job = this.jobs.get(id);
		if (!job || job.status !== 'paused') return false;

		job.status = 'pending';
		// Re-enqueue at front of queue (high priority)
		this.queue.unshift(id);
		this.logger.log(`Job resumed: [${job.type}] ${job.label}`);
		this.processQueue();
		return true;
	}

	/**
	 * Retry a failed or cancelled job by re-enqueuing it with the same
	 * descriptor. Looks the source job up first in the in-memory map
	 * (recent jobs that haven't been written to history yet) and then
	 * in the `job_history` table (everything older).
	 *
	 * Returns a structured result so callers can surface the *reason*
	 * a retry failed — "job not found", "job still running", "no
	 * handler registered for this type" — instead of an opaque null.
	 */
	retry(id: string): { ok: true; newId: string } | { ok: false; reason: string } {
		// 1. In-memory lookup (recent / non-history jobs)
		const live = this.jobs.get(id);
		if (live) {
			if (live.status === 'pending' || live.status === 'running') {
				return { ok: false, reason: 'Job is still pending or running.' };
			}
			this.jobs.delete(id);
			const newId = this.enqueue({
				type: live.type,
				label: live.label,
				payload: live.payload,
				priority: live.priority,
				details: live.details,
			});
			return { ok: true, newId };
		}

		// 2. job_history lookup (jobs that already finished)
		const row = this.database.db.select().from(jobHistory).where(eq(jobHistory.id, id)).get();
		if (!row) {
			return { ok: false, reason: `Job ${id} not found.` };
		}
		if (!this.handlers.has(row.type)) {
			return {
				ok: false,
				reason: `No handler registered for job type "${row.type}". The plugin or module that owns this job may have been disabled.`,
			};
		}
		let payload: Record<string, unknown> | undefined;
		try {
			payload = row.payload ? JSON.parse(row.payload) : undefined;
		} catch {
			return { ok: false, reason: 'Stored payload is not valid JSON.' };
		}
		const newId = this.enqueue({
			type: row.type,
			label: row.label,
			payload,
			priority: row.priority ?? undefined,
			details: row.details ?? undefined,
		});
		return { ok: true, newId };
	}

	/**
	 * Find jobs whose payload matches a key/value pair.
	 */
	findJobsByPayload(
		key: string,
		value: unknown,
		type?: string,
		statuses?: string[],
	): JobRecord[] {
		const result: JobRecord[] = [];
		for (const job of this.jobs.values()) {
			if (job.payload?.[key] !== value) continue;
			if (type && job.type !== type) continue;
			if (statuses && !statuses.includes(job.status)) continue;
			result.push(job);
		}
		return result;
	}

	/**
	 * Cancel all pending/running jobs matching a payload key/value.
	 */
	cancelByPayload(key: string, value: unknown, type?: string): JobRecord[] {
		const jobs = this.findJobsByPayload(key, value, type, ['pending', 'running']);
		const cancelled: JobRecord[] = [];
		for (const job of jobs) {
			if (this.cancel(job.id)) {
				cancelled.push(job);
			}
		}
		return cancelled;
	}

	/**
	 * Remove completed/failed jobs older than the given age (ms).
	 * Called internally for housekeeping.
	 */
	pruneOldJobs(maxAgeMs: number = 24 * 60 * 60 * 1000): number {
		const cutoff = Date.now() - maxAgeMs;
		let removed = 0;
		for (const [id, job] of this.jobs) {
			if (
				(job.status === 'completed' || job.status === 'failed') &&
				new Date(job.createdAt).getTime() < cutoff
			) {
				this.jobs.delete(id);
				removed++;
			}
		}
		return removed;
	}

	// ===========================================================
	// Scheduled / Recurring Jobs
	// ===========================================================

	/**
	 * Register a recurring job that enqueues a descriptor at an interval.
	 */
	schedule(options: ScheduledJobOptions): void {
		if (this.scheduledJobs.has(options.name)) {
			this.unschedule(options.name);
		}

		const task = new AsyncTask(
			options.name,
			async () => {
				this.enqueue(options.job);
			},
			(err) => {
				this.logger.error(`Scheduled job "${options.name}" error: ${err.message}`);
			},
		);

		const job = new SimpleIntervalJob(
			{ milliseconds: options.intervalMs, runImmediately: options.runImmediately ?? false },
			task,
			{ id: options.name },
		);

		this.scheduler.addSimpleIntervalJob(job);
		this.scheduledJobs.set(options.name, job);
		this.logger.log(`Scheduled job "${options.name}" every ${options.intervalMs}ms`);
	}

	/**
	 * Remove a scheduled recurring job.
	 */
	unschedule(name: string): void {
		if (this.scheduledJobs.has(name)) {
			this.scheduler.removeById(name);
			this.scheduledJobs.delete(name);
			this.logger.log(`Unscheduled job "${name}"`);
		}
	}

	/**
	 * List names of all registered scheduled jobs.
	 */
	listScheduledJobs(): string[] {
		return Array.from(this.scheduledJobs.keys());
	}

	// ===========================================================
	// Internal Queue Processing
	// ===========================================================

	private processQueue(): void {
		// After shutdown the DB is closed; a job's finally-block call to here would
		// otherwise throw "database connection is not open" and crash the process.
		if (this.stopped) return;
		let maxConcurrency = this.maxConcurrency;
		let maxIoConcurrency = this.maxIoConcurrency;
		try {
			const enc = this.settings.get<Record<string, unknown>>('encoding', {}) as any;
			maxConcurrency = enc?.maxConcurrentJobs ?? this.maxConcurrency;
			maxIoConcurrency = enc?.maxConcurrentIoJobs ?? this.maxIoConcurrency;
		} catch (err: any) {
			// Transient DB error (locked / closing) — fall back to the default and
			// don't take the whole process down over a queue-tick settings read.
			this.logger.warn(
				`processQueue: settings read failed, using default concurrency: ${err.message}`,
			);
		}
		// Heavy-I/O cap is meaningless above the global cap; never exceed it.
		const ioCap = Math.max(1, Math.min(maxIoConcurrency, maxConcurrency));

		// CPU+GPU parallel transcoding: encode jobs (pre-transcode / convert-mp4)
		// get their own cap of 1 GPU + N CPU slots; sprite/other heavy I/O jobs
		// stay under the normal io cap. Everything is still bounded by the
		// global cap. (The transcoder assigns the actual encoder per job via
		// encoder leases — first running encode gets the GPU, the rest the CPU.)
		let cpuParallel = false;
		let maxCpuJobs = 1;
		try {
			const enc = this.settings.get<Record<string, unknown>>('encoding', {}) as any;
			cpuParallel = !!enc?.cpuParallelTranscode;
			const n = Number(enc?.maxCpuTranscodeJobs);
			maxCpuJobs = Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
		} catch {
			/* settings read failed above too — stay conservative */
		}
		const encodeCap = cpuParallel ? Math.min(1 + maxCpuJobs, maxConcurrency) : ioCap;

		let heavyRunning = this.countRunningHeavy();
		let encodeRunning = this.countRunningEncode();

		// Per-feature sub-caps (e.g. music.maxConcurrentJobs) so one feature's
		// burst (a big music import) can't starve the other's jobs. Features
		// without a configured cap are bounded only by the global caps.
		const featureCaps = this.readFeatureCaps(maxConcurrency);
		const featureRunning = this.countRunningByFeature();

		// Scan the priority-ordered queue rather than always shifting the head: a
		// heavy job that's blocked by the I/O cap is LEFT in place while we look
		// further down for a light job that can still run. This serializes
		// sprite/transcode/convert work without idling the box on metadata/scans.
		let idx = 0;
		while (this.running.size < maxConcurrency && idx < this.queue.length) {
			const jobId = this.queue[idx];
			const job = jobId ? this.jobs.get(jobId) : undefined;

			// Drop stale/cancelled entries in place.
			if (!job || job.status !== 'pending') {
				this.queue.splice(idx, 1);
				continue;
			}

			// Idle-only jobs wait for a completely quiet system.
			if (job.idleOnly && this.running.size > 0) {
				idx++;
				continue;
			}

			const isEncode = this.registry.isEncode(job.type);
			const isHeavy = this.registry.isIoHeavy(job.type);
			const feature = this.registry.featureOf(job.type);
			const featureCap = feature ? featureCaps.get(feature) : undefined;
			if (feature && featureCap != null && (featureRunning.get(feature) ?? 0) >= featureCap) {
				// This feature is at its sub-cap — leave it queued, look further.
				idx++;
				continue;
			}
			if (cpuParallel && isEncode) {
				// Encode jobs ride their own GPU+CPU slot cap in parallel mode.
				if (encodeRunning >= encodeCap) {
					idx++;
					continue;
				}
			} else if (isHeavy && heavyRunning >= ioCap) {
				// Can't start another heavy job yet — skip past it (stays queued).
				idx++;
				continue;
			}

			// Eligible: remove from the queue (next job shifts into this index).
			this.queue.splice(idx, 1);

			const handler = this.handlers.get(job.type);
			if (!handler) {
				this.logger.warn(`No handler for job type "${job.type}" — skipping ${jobId}`);
				job.status = 'failed';
				job.error = `No handler registered for type "${job.type}"`;
				job.completedAt = nowISO();
				this.emitJobEvent(WsEvent.JOB_FAILED, job);
				continue;
			}

			if (isHeavy) heavyRunning++;
			if (isEncode) encodeRunning++;
			if (feature) featureRunning.set(feature, (featureRunning.get(feature) ?? 0) + 1);
			this.runJob(job, handler);
		}
	}

	/** Count currently-running encode jobs (registry `encode: true`). */
	private countRunningEncode(): number {
		let n = 0;
		for (const id of this.running) {
			const j = this.jobs.get(id);
			if (j && this.registry.isEncode(j.type)) n++;
		}
		return n;
	}

	/** Count currently-running heavy disk-I/O jobs (registry `ioHeavy: true`). */
	private countRunningHeavy(): number {
		let n = 0;
		for (const id of this.running) {
			const job = this.jobs.get(id);
			if (job && this.registry.isIoHeavy(job.type)) n++;
		}
		return n;
	}

	private countRunningByFeature(): Map<FeatureName, number> {
		const counts = new Map<FeatureName, number>();
		for (const id of this.running) {
			const job = this.jobs.get(id);
			const f = job ? this.registry.featureOf(job.type) : undefined;
			if (f) counts.set(f, (counts.get(f) ?? 0) + 1);
		}
		return counts;
	}

	/**
	 * Sub-caps per feature. Only music has one today (`music.maxConcurrentJobs`,
	 * default from DEFAULT_MUSIC_SETTINGS); never above the global cap.
	 */
	private readFeatureCaps(maxConcurrency: number): Map<FeatureName, number> {
		const caps = new Map<FeatureName, number>();
		let musicCap = DEFAULT_MUSIC_SETTINGS.maxConcurrentJobs;
		try {
			const music = this.settings.get<Record<string, unknown>>('music', {}) as any;
			const n = Number(music?.maxConcurrentJobs);
			if (Number.isFinite(n) && n >= 1) musicCap = Math.floor(n);
		} catch {
			/* transient settings read failure — keep the default */
		}
		caps.set('music', Math.max(1, Math.min(musicCap, maxConcurrency)));
		return caps;
	}

	private async runJob(job: JobRecord, handler: JobHandler): Promise<void> {
		job.status = 'running';
		job.startedAt = nowISO();
		this.running.add(job.id);
		this.emitJobEvent(WsEvent.JOB_STARTED, job);

		const helpers: JobHelpers = {
			reportProgress: (percent: number) => {
				job.progress = Math.min(100, Math.max(0, percent));
				this.emitJobEvent(WsEvent.JOB_PROGRESS, job);
			},
			log: (msg: string) => {
				this.logger.debug(`[${job.type}:${job.id.slice(0, 8)}] ${msg}`);
			},
			setDetails: (details: string) => {
				job.details = details;
				this.emitJobEvent(WsEvent.JOB_PROGRESS, job);
			},
		};

		const startTime = performance.now();

		try {
			const result = await handler(job, helpers);
			job.status = 'completed';
			job.progress = 100;
			job.result = result;
			job.completedAt = nowISO();
			this.emitJobEvent(WsEvent.JOB_COMPLETED, job);
			const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
			this.logger.log(`Job completed: [${job.type}] ${job.label} (${job.id}) in ${elapsed}s`);
		} catch (err: any) {
			job.status = 'failed';
			job.error = err?.message ?? 'Unknown error';
			job.completedAt = nowISO();
			this.emitJobEvent(WsEvent.JOB_FAILED, job);
			const elapsed = ((performance.now() - startTime) / 1000).toFixed(2);
			this.logger.error(
				`Job failed: [${job.type}] ${job.label} — ${job.error} (after ${elapsed}s)`,
			);
		} finally {
			this.running.delete(job.id);
			this.onCancelCallbacks.delete(job.id);
			this.writeJobHistory(job, startTime);
			this.processQueue();
		}
	}

	private writeJobHistory(job: JobRecord, startTime: number): void {
		try {
			const durationMs = Math.round(performance.now() - startTime);
			this.database.db
				.insert(jobHistory)
				.values({
					id: job.id,
					type: job.type,
					label: job.label,
					status: job.status,
					payload: job.payload ? JSON.stringify(job.payload) : null,
					priority: job.priority,
					progress: job.progress ?? 0,
					result: job.result ? JSON.stringify(job.result) : null,
					error: job.error ?? null,
					details: job.details ?? null,
					createdAt: job.createdAt,
					startedAt: job.startedAt ?? null,
					completedAt: job.completedAt ?? null,
					durationMs,
					movieId: (job.payload?.movieId as string) ?? null,
					movieTitle: (job.payload?.movieTitle as string) ?? job.label,
					filePath: (job.payload?.filePath as string) ?? null,
					quality: (job.payload?.quality as string) ?? null,
				})
				.run();
		} catch (err: any) {
			this.logger.warn(`Failed to write job history: ${err.message}`);
		}
	}

	private emitJobEvent(event: WsEvent, job: JobRecord): void {
		this.events.emit(event, {
			id: job.id,
			type: job.type,
			label: job.label,
			status: job.status,
			progress: job.progress,
			error: job.error,
			details: job.details,
			payload: job.payload,
			feature: job.feature,
			// Carry the result on terminal events so subscribers can
			// react with the handler's return value (grouping summary,
			// transcode result, etc.) without a follow-up GET.
			result: job.result,
		});
	}

	// ===========================================================
	// Lifecycle
	// ===========================================================

	onModuleDestroy(): void {
		// Stop the queue first so any job finishing mid-shutdown can't re-enter
		// processQueue() and hit the about-to-close database.
		this.stopped = true;

		// Mark all running jobs as interrupted
		const runningCount = this.running.size;
		for (const jobId of [...this.running]) {
			const job = this.jobs.get(jobId);
			if (!job) continue;
			const callback = this.onCancelCallbacks.get(jobId);
			if (callback) {
				try {
					callback();
				} catch {}
				this.onCancelCallbacks.delete(jobId);
			}
			job.status = 'failed';
			job.error = 'Server shutdown';
			job.completedAt = nowISO();
		}
		this.running.clear();

		// Mark pending jobs
		const pendingCount = this.queue.length;
		for (const jobId of this.queue) {
			const job = this.jobs.get(jobId);
			if (job) {
				job.status = 'failed';
				job.error = 'Server shutdown';
				job.completedAt = nowISO();
			}
		}
		this.queue.length = 0;

		if (runningCount > 0 || pendingCount > 0) {
			this.logger.warn(
				`Graceful shutdown: interrupted ${runningCount} running and ${pendingCount} pending jobs`,
			);
		}

		this.scheduler.stop();
		this.scheduledJobs.clear();
		this.logger.log('Job manager stopped');
	}
}
