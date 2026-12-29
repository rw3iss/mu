import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

/**
 * In-process fixed-window rate limiter for abuse-prone public endpoints
 * (login, registration, device pairing). Keys are caller-chosen, e.g.
 * `login:<ip>`. Single-process only — fine for Mu's one-box deployment.
 */
@Injectable()
export class RateLimiterService {
	private readonly windows = new Map<string, { count: number; resetAt: number }>();

	/** Count one hit; throws 429 (with Retry-After seconds in the body) over `limit`. */
	hit(key: string, limit: number, windowMs: number): void {
		const now = Date.now();
		let w = this.windows.get(key);
		if (!w || w.resetAt <= now) {
			w = { count: 0, resetAt: now + windowMs };
			this.windows.set(key, w);
			if (this.windows.size > 10_000) this.sweep(now);
		}
		w.count++;
		if (w.count > limit) {
			const retryAfter = Math.ceil((w.resetAt - now) / 1000);
			throw new HttpException(
				{
					statusCode: 429,
					error: 'rate_limited',
					message: 'Too many requests',
					retryAfter,
				},
				HttpStatus.TOO_MANY_REQUESTS,
			);
		}
	}

	private sweep(now: number): void {
		for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k);
	}
}

/** Client IP for rate-limit keys (honors X-Forwarded-For behind the proxy). */
export function clientIp(req: any): string {
	const fwd = req?.headers?.['x-forwarded-for'] as string | undefined;
	return (fwd ? fwd.split(',')[0]?.trim() : undefined) || req?.ip || 'unknown';
}
