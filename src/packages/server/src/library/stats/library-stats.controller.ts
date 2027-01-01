import type { LibraryStats } from '@mu/shared';
import { Controller, Get } from '@nestjs/common';
import { RequireAction } from '../../common/decorators/require-action.decorator.js';
import { LibraryStatsService } from './library-stats.service.js';

@Controller('library/stats')
export class LibraryStatsController {
	constructor(private readonly stats: LibraryStatsService) {}

	/** Library breakdown (years, genres, people, files, …); cached server-side. */
	@RequireAction('view:library')
	@Get()
	get(): Promise<LibraryStats> {
		return this.stats.get();
	}
}
