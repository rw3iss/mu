import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELP_DIR } from '../help.service.js';

/**
 * Drift guard for docs/help/api.md: every documented endpoint heading
 * (### `METHOD /api/v1/path`) must match a real controller route, found by
 * scanning controller sources for @Controller prefixes + method decorators.
 */
const SRC = resolve(import.meta.dirname, '..', '..');

function controllerFiles(dir: string): string[] {
	const out: string[] = [];
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) {
			if (name !== '__tests__' && name !== 'node_modules') out.push(...controllerFiles(p));
		} else if (name.endsWith('.controller.ts')) out.push(p);
	}
	return out;
}

const norm = (method: string, path: string) =>
	`${method.toUpperCase()} /${path
		.replace(/^\/+|\/+$/g, '')
		.replace(/:[A-Za-z0-9_]+/g, ':p')
		.replace(/\/+/g, '/')}`;

function routes(): Set<string> {
	const set = new Set<string>();
	for (const file of controllerFiles(SRC)) {
		const src = readFileSync(file, 'utf8');
		// Split on @Controller so each class uses its own prefix.
		const parts = src.split(/@Controller\(/).slice(1);
		for (const part of parts) {
			const prefix =
				part
					.match(/^\s*(?:'([^']*)'|"([^"]*)")?/)
					?.slice(1)
					.find((x) => x != null) ?? '';
			const re = /@(Get|Post|Put|Patch|Delete|Sse)\(\s*(?:'([^']*)'|"([^"]*)")?\s*\)/g;
			for (const m of part.matchAll(re)) {
				const verb = m[1] === 'Sse' ? 'GET' : m[1]!;
				const sub = m[2] ?? m[3] ?? '';
				set.add(norm(verb, `api/v1/${prefix}/${sub}`));
			}
		}
	}
	return set;
}

describe('docs/help/api.md', () => {
	const md = readFileSync(join(HELP_DIR, 'api.md'), 'utf8');
	const documented = [
		...md.matchAll(/^###\s+`(GET|POST|PUT|PATCH|DELETE)\s+([^`?\s]+)[^`]*`/gm),
	].map((m) => norm(m[1]!, m[2]!));

	it('documents endpoints', () => {
		expect(documented.length).toBeGreaterThan(50);
	});

	it('only documents routes that exist', () => {
		const real = routes();
		const missing = documented.filter((d) => !real.has(d));
		expect(missing).toEqual([]);
	});

	it('gives every endpoint a scope', () => {
		const blocks = md.split(/^###\s+/m).slice(1);
		const noScope = blocks
			.filter((b) => !/\*\*Scope:\*\*/.test(b))
			.map((b) => b.split('\n')[0]);
		expect(noScope).toEqual([]);
	});
});
