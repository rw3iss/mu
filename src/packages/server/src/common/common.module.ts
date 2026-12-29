import { Global, Module } from '@nestjs/common';
import { EntitiesModule } from '../entities/entities.module.js';
import { ApiTokenVerifier, MediaTokenIssuer, MovieScopeResolver } from './api-access/index.js';
import { GuidResolverService } from './guid-resolver.service.js';
import { AuthCacheService } from './permissions/auth-cache.service.js';
import { PermissionsService } from './permissions/permissions.service.js';
import { RateLimiterService } from './rate-limit/rate-limiter.service.js';
import { SessionRegistryService } from './session-registry.service.js';
import { ShareTokenVerifier } from './share-token.verifier.js';

@Global()
@Module({
	// Polymorphic entity core (resolver registry, purge, generic ratings).
	imports: [EntitiesModule],
	providers: [
		GuidResolverService,
		SessionRegistryService,
		ShareTokenVerifier,
		PermissionsService,
		AuthCacheService,
		ApiTokenVerifier,
		MovieScopeResolver,
		MediaTokenIssuer,
		RateLimiterService,
	],
	exports: [
		GuidResolverService,
		SessionRegistryService,
		ShareTokenVerifier,
		PermissionsService,
		AuthCacheService,
		ApiTokenVerifier,
		MovieScopeResolver,
		MediaTokenIssuer,
		RateLimiterService,
	],
})
export class CommonModule {}
