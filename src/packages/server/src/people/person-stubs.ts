import { nowISO, slugifyPersonName } from '@mu/shared';
import { eq } from 'drizzle-orm';
import type { DatabaseService } from '../database/database.service.js';
import { people } from '../database/schema/index.js';

export interface PersonStub {
	name: string;
	tmdbId: number;
	department?: string | null;
}

/**
 * Record the TMDB id of people seen in a movie's credits (directors, at
 * ingest) without any API call. Writes a `name:<slug>` row — the key the
 * movie page links to — so the person page later fetches the full record
 * by id instead of guessing from the name. An existing row without a TMDB
 * id (a past "not found") gets the id and loses its not-found flag.
 */
export function seedPersonStubs(database: DatabaseService, stubs: PersonStub[]): number {
	let written = 0;
	const now = nowISO();
	for (const s of stubs) {
		if (!s.name || !s.tmdbId) continue;
		const slug = slugifyPersonName(s.name);
		if (!slug) continue;
		const externalId = `name:${slug}`;
		const existing = database.db
			.select({ id: people.id, tmdbId: people.tmdbId })
			.from(people)
			.where(eq(people.externalId, externalId))
			.get();
		if (existing?.tmdbId) continue;
		if (existing) {
			database.db
				.update(people)
				.set({
					tmdbId: s.tmdbId,
					name: s.name,
					metadata: null,
					fetchedAt: null,
					updatedAt: now,
				})
				.where(eq(people.id, existing.id))
				.run();
		} else {
			database.db
				.insert(people)
				.values({
					id: crypto.randomUUID(),
					externalId,
					source: 'name',
					tmdbId: s.tmdbId,
					name: s.name,
					knownForDepartment: s.department ?? null,
					createdAt: now,
					updatedAt: now,
				})
				.onConflictDoNothing()
				.run();
		}
		written++;
	}
	return written;
}

/** Director stubs from a TMDB movie-details payload (`credits.crew`). */
export function directorStubsFromTmdb(details: unknown): PersonStub[] {
	const crew = (details as { credits?: { crew?: unknown[] } } | null)?.credits?.crew;
	if (!Array.isArray(crew)) return [];
	const out: PersonStub[] = [];
	for (const c of crew as { job?: string; name?: string; id?: number }[]) {
		if (c?.job === 'Director' && c.name && typeof c.id === 'number') {
			out.push({ name: c.name, tmdbId: c.id, department: 'Directing' });
		}
	}
	return out;
}
