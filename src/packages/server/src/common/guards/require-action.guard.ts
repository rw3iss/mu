import { type Action, type ApiScope, requiredScope } from '@mu/shared';
import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { API_SCOPE_KEY } from '../decorators/api-scope.decorator.js';
import { REQUIRE_ACTION_KEY } from '../decorators/require-action.decorator.js';
import { ROLES_KEY } from '../decorators/roles.decorator.js';
import { PermissionsService } from '../permissions/permissions.service.js';

/**
 * Enforces `@RequireAction(...)` after JwtAuthGuard + RolesGuard have run.
 *
 * Methods without a `@RequireAction` annotation pass through unchanged —
 * this is intentional during the transition from the legacy `@Roles()` /
 * unguarded endpoints to fully decorated controllers.
 */
@Injectable()
export class RequireActionGuard implements CanActivate {
	constructor(
		private readonly reflector: Reflector,
		private readonly permissions: PermissionsService,
	) {}

	canActivate(context: ExecutionContext): boolean {
		const targets = [context.getHandler(), context.getClass()];
		const action = this.reflector.getAllAndOverride<Action | undefined>(
			REQUIRE_ACTION_KEY,
			targets,
		);
		const request = context.switchToHttp().getRequest();
		const user = request.user;

		// API-token callers: the route's scope must be among the token's
		// effective scopes (role rights are still checked below). Applies to
		// undecorated routes too, so a token can never reach more than its scopes.
		if (user && Array.isArray(user.scopes)) {
			const roles = this.reflector.getAllAndOverride<string[] | undefined>(
				ROLES_KEY,
				targets,
			);
			const required = requiredScope({
				action,
				adminRole: !!roles?.includes('admin'),
				method: String(request.method ?? 'GET'),
				override: this.reflector.getAllAndOverride<ApiScope | undefined>(
					API_SCOPE_KEY,
					targets,
				),
			});
			if (!(user.scopes as ApiScope[]).includes(required)) {
				throw new ForbiddenException({
					statusCode: 403,
					error: 'insufficient_scope',
					required,
					message: `This API token lacks the "${required}" scope`,
				});
			}
		}

		if (!action) return true;
		if (!user) {
			throw new ForbiddenException(`Missing permission: ${action}`);
		}
		// Validated share-token requests: JwtAuthGuard already verified the
		// token, that the route is in the share allowlist, and that the token
		// is scoped to this movie. Such a request may perform read-only viewing
		// actions on its shared movie even though the synthetic `share` role
		// isn't granted `view:library` in the role table. Without this, every
		// share link 403s on the stream/movies routes (all `view:library`).
		if (request.shareToken && user.role === 'share' && SHARE_VIEW_ACTIONS.has(action)) {
			return true;
		}
		if (!this.permissions.can(user.role, action)) {
			throw new ForbiddenException(`Missing permission: ${action}`);
		}
		return true;
	}
}

/** Read-only viewing actions a valid, movie-scoped share token may satisfy. */
const SHARE_VIEW_ACTIONS = new Set<string>(['view:library', 'view:public', 'view:shared-movie']);
