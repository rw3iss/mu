import {
	renderMarkdown,
	requiredScope,
	scopesForRole,
	splitMarkdownSections,
	tokenCan,
} from '@mu/shared';
import { describe, expect, it } from 'vitest';
import { isApiTokenSecret, normalizePolicy } from '../../common/api-access/api-token.verifier.js';
import { propagateUrlCredential, withTokenParam } from '../../common/api-access/media-token.js';
import { normalizeUserCode } from '../device-auth.service.js';

describe('requiredScope', () => {
	it('maps actions + methods to scopes', () => {
		expect(requiredScope({ action: 'view:library', method: 'GET' })).toBe('library:read');
		expect(requiredScope({ action: 'view:library', method: 'POST' })).toBe('user:write');
		expect(requiredScope({ action: 'view:own-data', method: 'GET' })).toBe('user:read');
		expect(requiredScope({ action: 'view:own-data', method: 'PUT' })).toBe('user:write');
		expect(requiredScope({ action: 'edit:media', method: 'POST' })).toBe('media:write');
		expect(requiredScope({ action: 'admin:server', method: 'GET' })).toBe('admin');
		expect(requiredScope({ method: 'GET', adminRole: true })).toBe('admin');
		expect(requiredScope({ method: 'DELETE' })).toBe('user:write');
	});

	it('lets @ApiScope override reads/writes but never admin or media edits', () => {
		expect(requiredScope({ action: 'view:library', method: 'POST', override: 'stream' })).toBe(
			'stream',
		);
		expect(requiredScope({ action: 'admin:server', method: 'GET', override: 'stream' })).toBe(
			'admin',
		);
		expect(requiredScope({ action: 'edit:movie', method: 'PUT', override: 'stream' })).toBe(
			'media:write',
		);
	});
});

describe('scopesForRole / tokenCan', () => {
	it('caps scopes at the role and drops personal-only scopes for apps', () => {
		expect(scopesForRole('viewer')).toEqual([
			'library:read',
			'stream',
			'user:read',
			'user:write',
		]);
		expect(scopesForRole('contributor')).toContain('media:write');
		expect(scopesForRole('admin')).toContain('admin');
		expect(scopesForRole('admin', { app: true })).not.toContain('admin');
		expect(scopesForRole(undefined)).toEqual([]);
	});

	it('needs both the role action and the scope', () => {
		expect(tokenCan('viewer', ['library:read'], 'view:library', 'library:read')).toBe(true);
		expect(tokenCan('viewer', ['stream'], 'view:library', 'library:read')).toBe(false);
		expect(tokenCan('viewer', null, 'edit:movie', 'media:write')).toBe(false);
		expect(tokenCan('admin', null, 'edit:movie', 'media:write')).toBe(true);
	});
});

describe('token helpers', () => {
	it('recognises API token secrets', () => {
		expect(isApiTokenSecret('mu_pat_abc')).toBe(true);
		expect(isApiTokenSecret('mu_app_abc')).toBe(true);
		expect(isApiTokenSecret('eyJhbGciOi')).toBe(false);
		expect(isApiTokenSecret(null)).toBe(false);
	});

	it('normalizes the developer policy', () => {
		expect(normalizePolicy({})).toEqual({
			allowPersonalTokens: true,
			allowApps: true,
			maxTokenDays: 0,
		});
		expect(normalizePolicy({ allowApps: false, maxTokenDays: '30' })).toEqual({
			allowPersonalTokens: true,
			allowApps: false,
			maxTokenDays: 30,
		});
	});

	it('normalizes typed pairing codes', () => {
		expect(normalizeUserCode('k7qf 2m9d')).toBe('K7QF-2M9D');
		expect(normalizeUserCode('K7QF-2M9D')).toBe('K7QF-2M9D');
	});
});

describe('media URLs', () => {
	it('adds or replaces the token param', () => {
		expect(withTokenParam('/api/v1/stream/direct/f1', 'T')).toBe(
			'/api/v1/stream/direct/f1?token=T',
		);
		expect(withTokenParam('/api/v1/stream/direct/f1?audio=2', 'T')).toBe(
			'/api/v1/stream/direct/f1?audio=2&token=T',
		);
		expect(withTokenParam('/x?token=old&a=1', 'T')).toBe('/x?a=1&token=T');
	});

	it('propagates the URL credential into HLS manifests', () => {
		const m = '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\nseg-0.ts\nseg-1.ts?x=1\n';
		const out = propagateUrlCredential(m, { token: 'T' });
		expect(out).toContain('URI="init.mp4?token=T"');
		expect(out).toContain('\nseg-0.ts?token=T\n');
		expect(out).toContain('\nseg-1.ts?x=1&token=T\n');
		expect(propagateUrlCredential(m, {})).toBe(m);
		expect(propagateUrlCredential(m, { shareToken: 'S' })).toContain('seg-0.ts?shareToken=S');
	});
});

describe('markdown renderer', () => {
	it('escapes HTML and blocks unsafe links', () => {
		const html = renderMarkdown(
			'# Hi <b>\n\nA [x](javascript:alert(1)) and [ok](/help/api) `<code>`',
		);
		expect(html).toContain('<h1 id="hi-b">Hi &lt;b&gt;</h1>');
		expect(html).not.toContain('href="javascript');
		expect(html).toContain('<a href="/help/api">ok</a>');
		expect(html).toContain('<code>&lt;code&gt;</code>');
	});

	it('renders tables, lists and fences', () => {
		const html = renderMarkdown(
			'| a | b |\n|---|---|\n| 1 | 2 |\n\n- one\n- two\n\n```json\n{"a":1}\n```',
		);
		expect(html).toContain(
			'<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
		);
		expect(html).toContain('<ul><li>one</li><li>two</li></ul>');
		expect(html).toContain('<pre><code class="language-json">{&quot;a&quot;:1}</code></pre>');
	});

	it('splits ## sections, ignoring fenced code', () => {
		const { intro, sections } = splitMarkdownSections(
			'# T\nintro\n## A\nx\n```\n## not\n```\n## B\ny',
		);
		expect(intro).toContain('intro');
		expect(sections.map((s) => s.title)).toEqual(['A', 'B']);
	});
});
