import {
	type HelpDoc,
	type HelpDocSummary,
	renderMarkdown,
	splitMarkdownSections,
} from '@mu/shared';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Spinner } from '@/components/common/Spinner';
import { developerService } from '@/services/developer.service';
import styles from './HelpPage.module.scss';

interface HelpPageProps {
	path?: string;
	/** Route param; defaults to the overview page. */
	slug?: string;
}

/** Docs whose `##` sections render as collapsible panels (long references). */
const COLLAPSIBLE = new Set(['api']);

/**
 * `/help` and `/help/:slug` — Markdown help pages served by the server
 * (`docs/help/*.md`, `GET /help/:slug`), with a page nav on the left.
 */
export function HelpPage({ slug = 'overview' }: HelpPageProps) {
	const [docs, setDocs] = useState<HelpDocSummary[]>([]);
	const [doc, setDoc] = useState<HelpDoc | null>(null);
	const [error, setError] = useState(false);

	useEffect(() => {
		developerService
			.listHelp()
			.then(setDocs)
			.catch(() => {});
	}, []);

	useEffect(() => {
		setDoc(null);
		setError(false);
		developerService
			.getHelp(slug)
			.then(setDoc)
			.catch(() => setError(true));
	}, [slug]);

	// Open the section named in the URL hash (e.g. /help/api#streaming).
	useEffect(() => {
		if (!doc || !location.hash) return;
		const el = document.getElementById(decodeURIComponent(location.hash.slice(1)));
		if (el instanceof HTMLDetailsElement) el.open = true;
		el?.scrollIntoView({ block: 'start' });
	}, [doc]);

	return (
		<div class={styles.page}>
			<nav class={styles.nav} aria-label="Help pages">
				<div class={styles.navTitle}>Help</div>
				{docs.map((d) => (
					<a
						key={d.slug}
						href={d.slug === 'overview' ? '/help' : `/help/${d.slug}`}
						class={`${styles.navLink} ${d.slug === slug ? styles.navActive : ''}`}
					>
						{d.title}
					</a>
				))}
				<div class={styles.navNote}>
					Also as Markdown: <code>/api/v1/help/{slug}?format=md</code>
				</div>
			</nav>
			<main class={styles.content}>
				{error ? (
					<p class={styles.muted}>This help page was not found.</p>
				) : !doc ? (
					<div class={styles.loading}>
						<Spinner />
					</div>
				) : COLLAPSIBLE.has(doc.slug) ? (
					<SectionedDoc markdown={doc.markdown} />
				) : (
					<MarkdownView markdown={doc.markdown} />
				)}
			</main>
		</div>
	);
}

function MarkdownView({ markdown }: { markdown: string }) {
	const html = useMemo(() => renderMarkdown(markdown), [markdown]);
	// renderMarkdown escapes all text and allows only safe link targets.
	return <article class={styles.prose} dangerouslySetInnerHTML={{ __html: html }} />;
}

function SectionedDoc({ markdown }: { markdown: string }) {
	const { intro, sections } = useMemo(() => splitMarkdownSections(markdown), [markdown]);
	const [allOpen, setAllOpen] = useState<boolean | null>(null);
	return (
		<>
			<MarkdownView markdown={intro} />
			<div class={styles.sectionTools}>
				<button type="button" onClick={() => setAllOpen(true)}>
					Expand all
				</button>
				<button type="button" onClick={() => setAllOpen(false)}>
					Collapse all
				</button>
			</div>
			{sections.map((s) => (
				<details
					key={`${s.id}-${allOpen}`}
					id={s.id}
					class={styles.section}
					open={allOpen ?? undefined}
				>
					<summary class={styles.sectionTitle}>
						{s.title}
						<span class={styles.sectionCount}>
							{(s.markdown.match(/^###\s/gm) ?? []).length || ''}
						</span>
					</summary>
					<MarkdownView markdown={s.markdown} />
				</details>
			))}
		</>
	);
}
