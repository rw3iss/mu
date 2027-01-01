import type { LibraryStatPerson, LibraryStatRange, LibraryStatRow, LibraryStats } from '@mu/shared';
import { CAST_LEAD_DEPTH } from '@mu/shared';
import { useEffect, useState } from 'preact/hooks';
import { Icon } from '@/components/common/Icon';
import { Panel } from '@/components/common/Panel';
import { Spinner } from '@/components/common/Spinner';
import { StatBarList, type StatBarRow } from '@/components/stats/StatBarList';
import { type StatColumn, StatColumns } from '@/components/stats/StatColumns';
import { libraryStatsService } from '@/services/library-stats.service';
import { libraryFilterHref } from '@/state/libraryUrlFilters';
import { relativeTime } from '@/utils/time-format';
import styles from './LibraryStats.module.scss';

interface LibraryStatsProps {
	path?: string;
}

type CastDepth = 'top5' | 'top10' | 'all';
type RatingSource = 'imdb' | 'tmdb' | 'mu';

const CAST_DEPTH_OPTIONS: { value: CastDepth; label: string; depth: number | null }[] = [
	{ value: 'top5', label: `Top ${CAST_LEAD_DEPTH} billed`, depth: CAST_LEAD_DEPTH },
	{ value: 'top10', label: 'Top 10 billed', depth: 10 },
	{ value: 'all', label: 'Any billing', depth: null },
];
const RATING_OPTIONS: { value: RatingSource; label: string }[] = [
	{ value: 'imdb', label: 'IMDb' },
	{ value: 'tmdb', label: 'TMDB' },
	{ value: 'mu', label: 'Mu' },
];

/**
 * `/library/stats` — how the movie library is spread: years, genres, lead
 * cast, directors, studios, languages, file formats and more. Every row links
 * to the person page or to the Library filtered to exactly those titles.
 */
export function LibraryStatsPage(_props: LibraryStatsProps) {
	const [stats, setStats] = useState<LibraryStats | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [castDepth, setCastDepth] = useState<CastDepth>('top5');
	const [ratingSource, setRatingSource] = useState<RatingSource>('imdb');

	useEffect(() => {
		libraryStatsService
			.get()
			.then(setStats)
			.catch((e) => setError(e instanceof Error ? e.message : 'Could not load the stats.'));
	}, []);

	if (error) {
		return (
			<div class={styles.page}>
				<StatsHeader />
				<p class={styles.error}>{error}</p>
			</div>
		);
	}
	if (!stats) {
		return (
			<div class={styles.page}>
				<StatsHeader />
				<div class={styles.loading}>
					<Spinner />
				</div>
			</div>
		);
	}

	const t = stats.totals;
	const depth = CAST_DEPTH_OPTIONS.find((o) => o.value === castDepth)!;
	const tagRows = (rows: LibraryStatRow[], param: string): StatBarRow[] =>
		rows.map((r) => ({
			id: r.key || '__unknown',
			label: r.label,
			count: r.count,
			labelHref: r.key ? libraryFilterHref({ [param]: r.label }) : null,
		}));
	const codeRows = (rows: LibraryStatRow[], param: string): StatBarRow[] =>
		rows.map((r) => ({
			id: r.key || '__unknown',
			label: r.label,
			count: r.count,
			labelHref: r.key ? libraryFilterHref({ [param]: r.key }) : null,
		}));
	const personRows = (
		rows: LibraryStatPerson[],
		param: 'cast' | 'director' | 'writer',
	): StatBarRow[] =>
		rows.map((p) => ({
			id: p.personKey,
			label: p.name,
			count: p.count,
			imageUrl: p.profileUrl ?? null,
			labelHref: `/person/${encodeURIComponent(p.personKey)}`,
			countHref:
				param === 'cast'
					? libraryFilterHref({
							cast: p.filter,
							castDepth: depth.depth,
							castName: p.name,
						})
					: libraryFilterHref({ [param]: p.filter }),
		}));
	const rangeRows = (
		rows: LibraryStatRange[],
		toParams: (r: LibraryStatRange) => Record<string, string | number | null>,
	): StatBarRow[] =>
		rows.map((r) => ({
			id: r.label,
			label: r.label,
			count: r.count,
			labelHref: r.count > 0 ? libraryFilterHref(toParams(r)) : null,
		}));

	return (
		<div class={styles.page}>
			<StatsHeader generatedAt={stats.generatedAt} />

			<section class={styles.tiles} aria-label="Totals">
				<Tile value={t.titles} label="Titles" hint="A series or collection counts once" />
				<Tile value={t.movies} label="Movies and episodes" />
				<Tile value={t.series} label="TV series" />
				<Tile value={t.collections} label="Collections" />
				<Tile value={t.people} label="People" hint="Cast and directors" />
				<Tile
					text={formatHours(t.fileSeconds || t.runtimeMinutes * 60)}
					label="Play time"
				/>
				<Tile
					text={formatBytes(t.fileBytes)}
					label={`Storage (${t.files.toLocaleString()} files)`}
				/>
			</section>

			<div class={styles.grid}>
				<Panel
					title="Titles by year"
					subtitle="Click a column to see that year"
					class={styles.wide}
				>
					<StatColumns
						ariaLabel="Titles per release year"
						columns={yearColumns(stats.years)}
					/>
				</Panel>

				<Panel title="Decades">
					<StatBarList
						initial={20}
						rows={stats.decades.map((d) => ({
							id: String(d.decade),
							label: `${d.decade}s`,
							count: d.count,
							labelHref: libraryFilterHref({
								yearFrom: d.decade,
								yearTo: d.decade + 9,
							}),
						}))}
					/>
				</Panel>

				<Panel title="Genres" subtitle="Names from all providers are merged">
					<StatBarList initial={15} rows={tagRows(stats.genres, 'genre')} />
				</Panel>

				<Panel
					title="Cast"
					subtitle="Name opens the person; count opens the titles"
					actions={
						<Segmented
							value={castDepth}
							options={CAST_DEPTH_OPTIONS}
							onChange={setCastDepth}
						/>
					}
				>
					<StatBarList
						initial={15}
						withImages
						rows={personRows(stats.cast[castDepth], 'cast')}
					/>
				</Panel>

				<Panel title="Directors" subtitle="Name opens the person; count opens the titles">
					<StatBarList initial={15} rows={personRows(stats.directors, 'director')} />
				</Panel>

				<Panel title="Writers">
					<StatBarList initial={10} rows={personRows(stats.writers, 'writer')} />
				</Panel>

				<Panel title="Studios">
					<StatBarList initial={10} rows={tagRows(stats.studios, 'studio')} />
				</Panel>

				<Panel title="Keywords">
					<StatBarList initial={10} rows={tagRows(stats.keywords, 'keyword')} />
				</Panel>

				<Panel title="Languages">
					<StatBarList initial={10} rows={codeRows(stats.languages, 'language')} />
				</Panel>

				<Panel title="Countries">
					<StatBarList initial={10} rows={codeRows(stats.countries, 'country')} />
				</Panel>

				<Panel title="Certifications">
					<StatBarList
						initial={10}
						rows={tagRows(stats.contentRatings, 'contentRating')}
					/>
				</Panel>

				<Panel title="Runtime">
					<StatBarList
						rows={rangeRows(stats.runtimes, (r) => ({
							minRuntime: r.min,
							maxRuntime: r.max,
						}))}
					/>
				</Panel>

				<Panel
					title="Ratings"
					actions={
						<Segmented
							value={ratingSource}
							options={RATING_OPTIONS}
							onChange={setRatingSource}
						/>
					}
				>
					<StatBarList
						emptyText="No ratings from this source yet."
						rows={rangeRows(stats.ratings[ratingSource], (r) => ({
							minRating: r.min,
							maxRating: r.max,
							ratingSource: ratingSource === 'imdb' ? null : ratingSource,
						}))}
					/>
				</Panel>

				<Panel title="Added per month" class={styles.wide}>
					<StatColumns
						ariaLabel="Titles added per month"
						columns={monthColumns(stats.addedByMonth)}
					/>
				</Panel>

				<Panel title="Resolution">
					<StatBarList rows={codeRows(stats.files.resolutions, 'resolution')} />
				</Panel>

				<Panel title="Video codec">
					<StatBarList rows={codeRows(stats.files.videoCodecs, 'videoCodec')} />
				</Panel>

				<Panel title="Audio codec">
					<StatBarList rows={codeRows(stats.files.audioCodecs, 'audioCodec')} />
				</Panel>

				<Panel title="HDR">
					<StatBarList rows={codeRows(stats.files.hdr, 'hdr')} />
				</Panel>

				<Panel title="Most watched" subtitle="By number of members, then plays">
					{stats.mostWatched.length === 0 ? (
						<p class={styles.muted}>Nothing watched yet.</p>
					) : (
						<StatBarList
							unit="members"
							rows={stats.mostWatched.map((m) => ({
								id: m.movieId,
								label: m.year ? `${m.title} (${m.year})` : m.title,
								count: m.viewers,
								note: `${m.plays} ${m.plays === 1 ? 'play' : 'plays'}`,
								labelHref: `/movie/${m.movieId}`,
								countHref: null,
							}))}
						/>
					)}
				</Panel>

				<Panel
					title="Data coverage"
					subtitle={`Movies with each field, of ${t.movies.toLocaleString()}`}
				>
					<StatBarList
						initial={20}
						unit="movies"
						rows={Object.entries(stats.coverage)
							.sort((a, b) => b[1] - a[1])
							.map(([field, n]) => ({
								id: field,
								label: COVERAGE_LABELS[field] ?? field,
								count: n,
								note: t.movies ? `${Math.round((n / t.movies) * 100)}%` : undefined,
								countHref: null,
							}))}
					/>
				</Panel>
			</div>
		</div>
	);
}

const COVERAGE_LABELS: Record<string, string> = {
	metadata: 'Any metadata',
	cast: 'Cast',
	directors: 'Directors',
	genres: 'Genres',
	writers: 'Writers',
	studios: 'Studios',
	keywords: 'Keywords',
	year: 'Year',
	runtime: 'Runtime',
	language: 'Language',
	country: 'Country',
	contentRating: 'Certification',
	budget: 'Budget',
	imdbRating: 'IMDb rating',
};

function StatsHeader({ generatedAt }: { generatedAt?: string }) {
	return (
		<header class={styles.header}>
			<a href="/library" class={styles.back} aria-label="Back to the library">
				<Icon name="arrow-left" size={18} />
			</a>
			<div>
				<h1 class={styles.title}>Library Stats</h1>
				<p class={styles.subtitle}>
					How the movie library is spread. Counts are titles: a series or collection
					counts once.
					{generatedAt && <> Updated {relativeTime(generatedAt)}.</>}
				</p>
			</div>
		</header>
	);
}

function Tile({
	value,
	text,
	label,
	hint,
	href,
}: {
	value?: number;
	text?: string;
	label: string;
	hint?: string;
	href?: string;
}) {
	const body = (
		<>
			<span class={styles.tileValue}>{text ?? (value ?? 0).toLocaleString()}</span>
			<span class={styles.tileLabel}>{label}</span>
		</>
	);
	return href ? (
		<a class={styles.tile} href={href} title={hint}>
			{body}
		</a>
	) : (
		<div class={styles.tile} title={hint}>
			{body}
		</div>
	);
}

function Segmented<T extends string>({
	value,
	options,
	onChange,
}: {
	value: T;
	options: { value: T; label: string }[];
	onChange: (v: T) => void;
}) {
	return (
		<div class={styles.segmented} role="radiogroup">
			{options.map((o) => (
				<button
					key={o.value}
					type="button"
					role="radio"
					aria-checked={o.value === value}
					class={`${styles.segment} ${o.value === value ? styles.segmentActive : ''}`}
					onClick={(e) => {
						e.stopPropagation();
						onChange(o.value);
					}}
				>
					{o.label}
				</button>
			))}
		</div>
	);
}

/** Every year from the first to the last (empty years keep their slot). */
function yearColumns(years: { year: number; count: number }[]): StatColumn[] {
	if (years.length === 0) return [];
	const byYear = new Map(years.map((y) => [y.year, y.count]));
	const first = years[0]!.year;
	const last = years[years.length - 1]!.year;
	const out: StatColumn[] = [];
	for (let y = first; y <= last; y++) {
		out.push({
			id: String(y),
			label: String(y),
			count: byYear.get(y) ?? 0,
			href: libraryFilterHref({ yearFrom: y, yearTo: y }),
		});
	}
	return out;
}

/** Every month from the first to the last (empty months keep their slot). */
function monthColumns(rows: LibraryStatRow[]): StatColumn[] {
	if (rows.length === 0) return [];
	const byMonth = new Map(rows.map((r) => [r.key, r.count]));
	const [fy, fm] = rows[0]!.key.split('-').map(Number) as [number, number];
	const [ly, lm] = rows[rows.length - 1]!.key.split('-').map(Number) as [number, number];
	const out: StatColumn[] = [];
	let y = fy;
	let m = fm;
	while (y < ly || (y === ly && m <= lm)) {
		const key = `${y}-${String(m).padStart(2, '0')}`;
		out.push({
			id: key,
			label: key,
			count: byMonth.get(key) ?? 0,
			href: libraryFilterHref({ addedFrom: key, addedTo: key }),
		});
		if (m === 12) {
			m = 1;
			y++;
		} else {
			m++;
		}
	}
	return out;
}

function formatHours(seconds: number): string {
	const hours = seconds / 3600;
	if (hours >= 48) return `${Math.round(hours / 24).toLocaleString()} days`;
	return `${Math.round(hours).toLocaleString()} hours`;
}

function formatBytes(bytes: number): string {
	const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
	let v = bytes;
	let i = 0;
	while (v >= 1024 && i < units.length - 1) {
		v /= 1024;
		i++;
	}
	return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}
