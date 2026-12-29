import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module.js';
import {
	AdminApiController,
	DeviceController,
	MeApiController,
	WhoAmIController,
} from './api-access.controller.js';
import { ApiAppsService } from './api-apps.service.js';
import { ApiTokensService } from './api-tokens.service.js';
import { DeveloperPolicyService } from './developer-policy.service.js';
import { DeviceAuthService } from './device-auth.service.js';

/**
 * Third-party API access: personal access tokens, registered apps with
 * device pairing, and the admin policy. Request authentication itself lives
 * in `common/api-access` (ApiTokenVerifier, used by the global JwtAuthGuard).
 * See docs/help/developers.md.
 */
@Module({
	imports: [SettingsModule],
	controllers: [WhoAmIController, MeApiController, DeviceController, AdminApiController],
	providers: [ApiTokensService, ApiAppsService, DeviceAuthService, DeveloperPolicyService],
	exports: [ApiTokensService],
})
export class ApiAccessModule {}
