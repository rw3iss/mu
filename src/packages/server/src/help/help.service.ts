import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { HelpDoc, HelpDocSummary } from '@mu/shared';
import { Injectable, NotFoundException } from '@nestjs/common';

/** Repo root (…/src/packages/server/{src,dist}/help → up five). */
const PROJECT_ROOT = resolve(import.meta.dirname, '..', '..', '..', '..', '..');
export const HELP_DIR = resolve(PROJECT_ROOT, 'docs', 'help');

/** Docs listed first, in this order; any other `*.md` follows alphabetically. */
const ORDER = ['overview', 'developers', 'api'];
const SLUG = /^[a-z0-9-]+$/;

/**
 * In-app help pages: Markdown files in `docs/help/` (one per slug). Title =
 * the first `# ` heading, summary = the first paragraph. Re-read when the
 * file changes, so doc edits ship with a plain deploy.
 */
@Injectable()
export class HelpService {
	private readonly cache = new Map<string, { mtime: number; doc: HelpDoc }>();

	list(): HelpDocSummary[] {
		let files: string[] = [];
		try {
			files = readdirSync(HELP_DIR).filter((f) => f.endsWith('.md'));
		} catch {
			return [];
		}
		const slugs = files.map((f) => f.slice(0, -3)).filter((s) => SLUG.test(s));
		slugs.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
		return slugs.map((slug) => {
			const { title, summary } = this.get(slug);
			return { slug, title, summary };
		});
	}

	get(slug: string): HelpDoc {
		if (!SLUG.test(slug)) throw new NotFoundException('Help page not found');
		const path = resolve(HELP_DIR, `${slug}.md`);
		let mtime: number;
		try {
			mtime = statSync(path).mtimeMs;
		} catch {
			throw new NotFoundException('Help page not found');
		}
		const hit = this.cache.get(slug);
		if (hit && hit.mtime === mtime) return hit.doc;
		const markdown = readFileSync(path, 'utf8');
		const doc: HelpDoc = { slug, markdown, ...parseMeta(markdown, slug) };
		this.cache.set(slug, { mtime, doc });
		return doc;
	}
}

function rank(slug: string): number {
	const i = ORDER.indexOf(slug);
	return i === -1 ? ORDER.length : i;
}

export function parseMeta(md: string, slug: string): { title: string; summary: string } {
	const lines = md.split('\n');
	const title =
		lines
			.find((l) => /^#\s+/.test(l))
			?.replace(/^#\s+/, '')
			.trim() ?? slug;
	let summary = '';
	let afterTitle = false;
	for (const l of lines) {
		if (/^#\s+/.test(l)) {
			afterTitle = true;
			continue;
		}
		if (!afterTitle) continue;
		const t = l.trim();
		if (!t) {
			if (summary) break;
			continue;
		}
		if (/^(#|```|\||>|-|\*|\d+\.)/.test(t)) {
			if (summary) break;
			continue;
		}
		summary += `${summary ? ' ' : ''}${t}`;
	}
	return { title, summary: summary.replace(/[`*_]|\[([^\]]+)\]\([^)]+\)/g, '$1').slice(0, 240) };
}
