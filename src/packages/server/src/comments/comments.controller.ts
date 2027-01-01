import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { RequireAction } from '../common/decorators/require-action.decorator.js';
import { readSingleFilePart } from '../uploads/image-upload.js';
import { UploadsService } from '../uploads/uploads.service.js';
import { CommentsService } from './comments.service.js';

@Controller('comments')
export class CommentsController {
	constructor(
		private readonly comments: CommentsService,
		private readonly uploads: UploadsService,
	) {}

	/**
	 * Upload an image (GIF/PNG/JPEG/WebP by magic bytes, ≤ 8 MB, multipart, one
	 * file) to attach to a comment. Returns `{ url }`; send it as `imageUrl`
	 * when creating the comment.
	 */
	@RequireAction('view:own-data')
	@Post('image')
	async uploadImage(@Req() req: FastifyRequest) {
		const buffer = await readSingleFilePart(req);
		return { url: await this.uploads.saveAttachmentImage(buffer, 'comments') };
	}

	/**
	 * Comment tree for a movie. `view:library` is satisfied by a valid
	 * movie-scoped share token too (X-Share-Token / ?shareToken=), so public
	 * watch pages can load comments — `/api/v1/comments` is in the share
	 * route allowlist.
	 */
	@RequireAction('view:library')
	@Get('movie/:movieId')
	list(@Param('movieId') movieId: string, @CurrentUser('id') userId: string) {
		return {
			comments: this.comments.getForMovie(movieId, userId),
			count: this.comments.count({ type: 'movie', id: movieId }),
		};
	}

	/** A user's comments across movies (profile pages). */
	@RequireAction('view:library')
	@Get('user/:userId')
	listByUser(
		@Param('userId') userId: string,
		@Query('page') page?: string,
		@Query('pageSize') pageSize?: string,
	) {
		return this.comments.listByUser(
			userId,
			parseInt(page ?? '1', 10) || 1,
			parseInt(pageSize ?? '20', 10) || 20,
		);
	}

	@RequireAction('view:own-data')
	@Post('movie/:movieId')
	create(
		@Param('movieId') movieId: string,
		@CurrentUser('id') userId: string,
		@Body()
		body: {
			text: string;
			timeSeconds?: number | null;
			parentId?: string | null;
			imageUrl?: string | null;
		},
	) {
		return {
			comments: this.comments.create(
				{ type: 'movie', id: movieId },
				userId,
				body ?? ({} as any),
			),
		};
	}

	@RequireAction('view:own-data')
	@Patch(':id')
	update(
		@Param('id') id: string,
		@CurrentUser('id') userId: string,
		@Body() body: { text?: string; timeSeconds?: number | null },
	) {
		return { comments: this.comments.update(id, userId, body ?? {}) };
	}

	@RequireAction('view:own-data')
	@Delete(':id')
	remove(
		@Param('id') id: string,
		@CurrentUser('id') userId: string,
		@CurrentUser('role') role: string,
	) {
		return { comments: this.comments.remove(id, userId, role === 'admin') };
	}

	@RequireAction('view:own-data')
	@Post(':id/react')
	react(
		@Param('id') id: string,
		@CurrentUser('id') userId: string,
		@Body() body: { emoji: string },
	) {
		return { comments: this.comments.toggleReaction(id, userId, body?.emoji ?? '') };
	}
}
