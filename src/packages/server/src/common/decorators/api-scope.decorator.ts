import type { ApiScope as ApiScopeId } from '@mu/shared';
import { SetMetadata } from '@nestjs/common';

export const API_SCOPE_KEY = 'apiScope';

/**
 * Override the API-token scope a route (or whole controller) needs, when the
 * default derived from `@RequireAction` + HTTP method is wrong — e.g. stream
 * routes are `view:library` but need the `stream` scope, including their
 * POST progress/seek calls. Only affects API-token callers.
 */
export const ApiScope = (scope: ApiScopeId) => SetMetadata(API_SCOPE_KEY, scope);
