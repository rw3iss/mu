import { Controller, Get, NotFoundException, Param, Post } from '@nestjs/common';
import { inArray } from 'drizzle-orm';
import { RequireAction } from '../common/decorators/require-action.decorator.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { DatabaseService } from '../database/database.service.js';
import { movies } from '../database/schema/index.js';
import { PeopleService } from './people.service.js';

@Controller('people')
export class PeopleController {
	constructor(
		private readonly people: PeopleService,
		private readonly database: DatabaseService,
	) {}

	@Post('admin/resolve-missing')
	@Roles('admin')
	@RequireAction('edit:app-settings')
	resolveMissing() {
		return { ok: true, ...this.people.enqueueResolveMissing() };
	}

	@RequireAction('view:library')
	@Get(':key')
	async get(@Param('key') key: string) {
		const person = await this.people.getOrFetch(key);
		if (!person) throw new NotFoundException('Person not found');

		// Cross-reference known-for credits against the library so the
		// client can render "in your library" affordances without an
		// extra roundtrip per credit.
		const tmdbIds = person.knownForMovies
			.filter((c) => c.mediaType === 'movie')
			.map((c) => c.tmdbId);
		if (tmdbIds.length > 0) {
			const owned = this.database.db
				.select({ id: movies.id, tmdbId: movies.tmdbId })
				.from(movies)
				.where(inArray(movies.tmdbId, tmdbIds))
				.all();
			const tmdbToId = new Map<number, string>();
			for (const r of owned) if (r.tmdbId) tmdbToId.set(r.tmdbId, r.id);
			for (const c of person.knownForMovies) {
				c.movieId = tmdbToId.get(c.tmdbId) ?? null;
			}
		}

		return { person };
	}
}
