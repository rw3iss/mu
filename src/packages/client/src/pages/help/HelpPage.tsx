import {
	type HelpDoc,
	type HelpDocSummary,
	renderMarkdown,
	splitMarkdownSections,
} from '@mu/shared';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Button } from '@/components/common/Button';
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
	const [navError, setNavError] = useState(false);
	const [error, setError] = useState(false);
	// Bumped by "Retry" to re-run the loaders below.
	const [attempt, setAttempt] = useState(0);

	useEffect(() => {
		setNavError(false);
		developerService
			.listHelp()
			.then(setDocs)
			.catch(() => setNavError(true));
	}, [attempt]);

	useEffect(() => {
		setDoc(null);
		setError(false);
		developerService
			.getHelp(slug)
			.then(setDoc)
			.catch(() => setError(true));
	}, [slug, attempt]);

	const retry = () => setAttempt((n) => n + 1);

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
				{navError && (
					<div class={styles.navNote} role="alert">
						Could not load the page list.{' '}
						<button type="button" class={styles.linkButton} onClick={retry}>
							Retry
						</button>
					</div>
				)}
				{docs.map((d) => (
					<a
						key={d.slug}
						href={d.slug === 'overview' ? '/help' : `/help/${d.slug}`}
						class={`${styles.navLink} ${d.slug === slug ? styles.navActive : ''}`}
						aria-current={d.slug === slug ? 'page' : undefined}
					>
						{d.title}
					</a>
				))}
				<div class={styles.navNote}>
					Also as Markdown: <code>/api/v1/help/{slug}?format=md</code>
				</div>
			</nav>
			<section class={styles.content}>
				{error ? (
					<div class={styles.errorState} role="alert">
						<p class={styles.muted}>This help page could not be loaded.</p>
						<Button size="sm" variant="secondary" onClick={retry}>
							Retry
						</Button>
					</div>
				) : !doc ? (
					<div class={styles.loading}>
						<Spinner />
					</div>
				) : COLLAPSIBLE.has(doc.slug) ? (
					<SectionedDoc markdown={doc.markdown} />
				) : (
					<MarkdownView markdown={doc.markdown} />
				)}
			</section>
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
	// `gen` changes on every Expand/Collapse click so the <details> remount
	// even when the target state is unchanged (the user may have toggled
	// panels by hand in between — a repeat "Expand all" must still expand).
	const [bulk, setBulk] = useState<{ open: boolean | null; gen: number }>({
		open: null,
		gen: 0,
	});
	const allOpen = bulk.open;
	const setAllOpen = (open: boolean) => setBulk((b) => ({ open, gen: b.gen + 1 }));
	return (
		<>
			<MarkdownView markdown={intro} />
			<div class={styles.sectionTools}>
				<Button size="sm" variant="secondary" onClick={() => setAllOpen(true)}>
					Expand all
				</Button>
				<Button size="sm" variant="secondary" onClick={() => setAllOpen(false)}>
					Collapse all
				</Button>
			</div>
			{sections.map((s) => (
				<details
					key={`${s.id}-${bulk.gen}`}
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
