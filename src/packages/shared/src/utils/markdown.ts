/**
 * Small, dependency-free Markdown → HTML renderer for Mu's own help docs.
 *
 * Supports: ATX headings (with slug ids), paragraphs, fenced code blocks,
 * unordered/ordered lists (one level), blockquotes, horizontal rules, GFM
 * tables, and inline code / bold / italic / links. All text is HTML-escaped
 * first and link URLs are restricted to http(s), mailto, relative and `#`
 * targets, so the output is safe to inject even for untrusted input.
 */

const ESC: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;',
};

export function escapeHtml(s: string): string {
	return s.replace(/[&<>"']/g, (c) => ESC[c]!);
}

/** Heading text → anchor id (`### \`GET /api/v1/x\`` → `get-api-v1-x`). */
export function slugifyHeading(text: string): string {
	return text
		.toLowerCase()
		.replace(/`/g, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}

function safeUrl(url: string): string | null {
	const u = url.trim();
	if (/^(https?:|mailto:)/i.test(u) || u.startsWith('/') || u.startsWith('#')) return u;
	return null;
}

/** Inline formatting on raw (unescaped) text. */
export function renderInline(raw: string): string {
	// Pull code spans out first so their contents are not formatted.
	const codes: string[] = [];
	let s = raw.replace(/`([^`]+)`/g, (_, c: string) => {
		codes.push(`<code>${escapeHtml(c)}</code>`);
		return `\uE000${codes.length - 1}\uE000`;
	});
	s = escapeHtml(s);
	s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text: string, url: string) => {
		const href = safeUrl(url.replace(/&amp;/g, '&'));
		return href ? `<a href="${escapeHtml(href)}">${text}</a>` : m;
	});
	s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
	s = s.replace(/(^|[^\w*])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>');
	s = s.replace(/(^|[^\w])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>');
	return s.replace(/\uE000(\d+)\uE000/g, (_, i: string) => codes[Number(i)]!);
}

function splitRow(line: string): string[] {
	return line
		.trim()
		.replace(/^\|/, '')
		.replace(/\|$/, '')
		.split(/(?<!\\)\|/)
		.map((c) => c.trim().replace(/\\\|/g, '|'));
}

export function renderMarkdown(md: string): string {
	const lines = md.replace(/\r\n?/g, '\n').split('\n');
	const out: string[] = [];
	let i = 0;
	let para: string[] = [];

	const flushPara = () => {
		if (para.length) out.push(`<p>${renderInline(para.join(' '))}</p>`);
		para = [];
	};

	while (i < lines.length) {
		const line = lines[i]!;

		const fence = line.match(/^```\s*([\w-]*)\s*$/);
		if (fence) {
			flushPara();
			const body: string[] = [];
			i++;
			while (i < lines.length && !/^```\s*$/.test(lines[i]!)) body.push(lines[i++]!);
			i++;
			const lang = fence[1] ? ` class="language-${fence[1]}"` : '';
			out.push(`<pre><code${lang}>${escapeHtml(body.join('\n'))}</code></pre>`);
			continue;
		}

		const h = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
		if (h) {
			flushPara();
			const level = h[1]!.length;
			const text = h[2]!;
			out.push(`<h${level} id="${slugifyHeading(text)}">${renderInline(text)}</h${level}>`);
			i++;
			continue;
		}

		if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) {
			flushPara();
			out.push('<hr />');
			i++;
			continue;
		}

		if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
			flushPara();
			const head = splitRow(line);
			i += 2;
			const rows: string[][] = [];
			while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!))
				rows.push(splitRow(lines[i++]!));
			out.push(
				`<table><thead><tr>${head.map((c) => `<th>${renderInline(c)}</th>`).join('')}</tr></thead><tbody>${rows
					.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join('')}</tr>`)
					.join('')}</tbody></table>`,
			);
			continue;
		}

		if (/^\s*>/.test(line)) {
			flushPara();
			const body: string[] = [];
			while (i < lines.length && /^\s*>/.test(lines[i]!))
				body.push(lines[i++]!.replace(/^\s*>\s?/, ''));
			out.push(`<blockquote>${renderMarkdown(body.join('\n'))}</blockquote>`);
			continue;
		}

		const ul = /^\s*[-*+]\s+/;
		const ol = /^\s*\d+[.)]\s+/;
		if (ul.test(line) || ol.test(line)) {
			flushPara();
			const ordered = ol.test(line);
			const marker = ordered ? ol : ul;
			const items: string[] = [];
			while (i < lines.length) {
				const l = lines[i]!;
				if (marker.test(l)) items.push(l.replace(marker, ''));
				else if (/^\s{2,}\S/.test(l) && items.length)
					items[items.length - 1] += ` ${l.trim()}`;
				else break;
				i++;
			}
			const tag = ordered ? 'ol' : 'ul';
			out.push(
				`<${tag}>${items.map((t) => `<li>${renderInline(t)}</li>`).join('')}</${tag}>`,
			);
			continue;
		}

		if (!line.trim()) {
			flushPara();
			i++;
			continue;
		}

		para.push(line.trim());
		i++;
	}
	flushPara();
	return out.join('\n');
}

/** Split a doc into its `## ` sections (title + body markdown), for collapsible views. */
export function splitMarkdownSections(md: string): {
	intro: string;
	sections: { title: string; id: string; markdown: string }[];
} {
	const lines = md.replace(/\r\n?/g, '\n').split('\n');
	const intro: string[] = [];
	const sections: { title: string; id: string; markdown: string }[] = [];
	let inFence = false;
	for (const line of lines) {
		if (/^```/.test(line)) inFence = !inFence;
		const m = !inFence && line.match(/^##\s+(.*?)\s*$/);
		if (m) {
			sections.push({ title: m[1]!, id: slugifyHeading(m[1]!), markdown: '' });
			continue;
		}
		if (sections.length) sections[sections.length - 1]!.markdown += `${line}\n`;
		else intro.push(line);
	}
	return { intro: intro.join('\n'), sections };
}
