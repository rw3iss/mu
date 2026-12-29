import { renderMarkdown } from '@mu/shared';
import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { RequireAction } from '../common/decorators/require-action.decorator.js';
import { HelpService } from './help.service.js';

/**
 * Help pages for signed-in members and API clients. `format=md` returns the
 * raw Markdown (`text/markdown`), `format=html` a rendered HTML fragment,
 * default JSON `{ slug, title, summary, markdown }`.
 */
@Controller('help')
export class HelpController {
	constructor(private readonly help: HelpService) {}

	@RequireAction('view:library')
	@Get()
	list() {
		return this.help.list();
	}

	@RequireAction('view:library')
	@Get(':slug')
	get(
		@Param('slug') slug: string,
		@Query('format') format: string | undefined,
		@Res() reply: FastifyReply,
	) {
		const doc = this.help.get(slug);
		if (format === 'md' || format === 'markdown') {
			return reply.header('Content-Type', 'text/markdown; charset=utf-8').send(doc.markdown);
		}
		if (format === 'html') {
			return reply
				.header('Content-Type', 'text/html; charset=utf-8')
				.send(`<article class="mu-help">\n${renderMarkdown(doc.markdown)}\n</article>`);
		}
		return reply.send(doc);
	}
}
