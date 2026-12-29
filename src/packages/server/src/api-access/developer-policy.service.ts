import type { DeveloperPolicy } from '@mu/shared';
import { Injectable } from '@nestjs/common';
import {
	ApiTokenVerifier,
	DEVELOPER_POLICY_KEY,
	normalizePolicy,
} from '../common/api-access/index.js';
import { SettingsService } from '../settings/settings.service.js';

/** Admin switches for API access (Settings → Developer). */
@Injectable()
export class DeveloperPolicyService {
	constructor(
		private readonly settings: SettingsService,
		private readonly verifier: ApiTokenVerifier,
	) {}

	get(): DeveloperPolicy {
		return this.verifier.policy();
	}

	set(raw: unknown): DeveloperPolicy {
		const v = normalizePolicy(raw);
		this.settings.set(DEVELOPER_POLICY_KEY, v);
		this.verifier.invalidate();
		return v;
	}
}
