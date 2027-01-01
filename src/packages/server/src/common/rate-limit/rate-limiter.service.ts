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

/**
 * Client IP for rate-limit keys. Uses Fastify's `req.ip`, which honors
 * X-Forwarded-For only from trusted (loopback) proxies — see `trustProxy` in
 * main.ts. Never read the header directly: any caller can set it.
 */
export function clientIp(req: any): string {
	return req?.ip || 'unknown';
}
