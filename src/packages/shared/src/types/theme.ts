/**
 * Optional palette of raw CSS custom-property overrides.
 *
 * Keys are the un-prefixed token name (e.g. `color-bg-primary`,
 * `surface-overlay-1`, `shadow-glow`). Values are any valid CSS value.
 * When present, these are written verbatim to `:root` after the base
 * SCSS defaults, letting curated themes paint every surface — not just
 * accent + page bg + panel bg.
 *
 * Existing user-saved themes (which only have the base config below)
 * stay 100% compatible: any token not listed here falls back to the
 * SCSS default in `_variables.scss`.
 */
export type ThemeTokens = Partial<Record<string, string>>;

export interface ThemeConfig {
	accentColor: string;
	pageBg: string;
	panelBg: string;
	/**
	 * Hover-highlight background for rows, section headers, nav/sidebar items,
	 * and menu entries (maps to `--color-bg-hover`). Optional for backward
	 * compatibility — themes without it fall back to the SCSS default, which
	 * tracks the elevated surface.
	 */
	hoverBg?: string;
	/** Section/field label + heading text colour (`--color-label`). */
	labelColor?: string;
	/** General body / content text colour (overrides `--color-text-primary`). */
	textColor?: string;
	/** Filled (primary) button background (`--color-btn-bg`). */
	buttonBg?: string;
	/** Text on filled buttons (`--color-btn-text`). */
	buttonText?: string;
	/** Foreground colour on hovered rows/items (`--color-hover-text`). */
	hoverText?: string;
	/** Input / select / textarea background (`--color-input-bg`). */
	inputBg?: string;
	/** Input / select / textarea text (`--color-input-text`). */
	inputText?: string;
	/**
	 * Small secondary "subtext" labels — card meta (year, character, vote
	 * count), captions, timestamps (`--color-subtext`). Falls back to a mix
	 * of the theme's secondary and muted text.
	 */
	subtextColor?: string;
	/** Movie / item titles on cards (`--color-card-title`). */
	cardTitleColor?: string;
	/** Page titles, the big `<h1>` of each page (`--color-heading`). */
	headingColor?: string;
	/**
	 * Per-role text size multipliers on top of the font scale (1 = default).
	 * Each maps to `--scale-<role-css>`; see {@link TEXT_ROLES}.
	 */
	textScales?: Partial<Record<TextRole, number>>;
	itemSpacing: string;
	itemRadius: number;
	cardBorder: { width: number; color: string; opacity: number };
	disableHover: boolean;
	textScale: number;
	/** Optional rich-palette override. See {@link ThemeTokens}. */
	tokens?: ThemeTokens;
}

/** Text roles a theme can size independently (see `TEXT_ROLES`). */
export type TextRole =
	| 'pageTitle'
	| 'sectionTitle'
	| 'label'
	| 'body'
	| 'subtext'
	| 'cardTitle'
	| 'button'
	| 'input';

export interface TextRoleInfo {
	role: TextRole;
	/** CSS suffix: `--scale-<css>` (and the `role-text` SCSS mixin name). */
	css: string;
	label: string;
	description: string;
}

/**
 * The text roles with a size multiplier in the theme editor. The client
 * applies `config.textScales[role]` to `--scale-<css>`; components size
 * their text with `calc(var(--font-size-*) * var(--scale-<css>))` (SCSS
 * mixins `role-text` / `role-size`).
 */
export const TEXT_ROLES: readonly TextRoleInfo[] = [
	{
		role: 'pageTitle',
		css: 'page-title',
		label: 'Page Titles',
		description: 'The big heading of each page',
	},
	{
		role: 'sectionTitle',
		css: 'section-title',
		label: 'Section Titles',
		description: 'Panel and section headings',
	},
	{ role: 'label', css: 'label', label: 'Labels', description: 'Field and setting labels' },
	{
		role: 'body',
		css: 'body',
		label: 'Body Text',
		description: 'Overviews, biographies, comments, help text',
	},
	{
		role: 'subtext',
		css: 'subtext',
		label: 'Subtext',
		description: 'Card meta (year, role, votes), captions, timestamps',
	},
	{
		role: 'cardTitle',
		css: 'card-title',
		label: 'Card Titles',
		description: 'Movie and item names on cards',
	},
	{ role: 'button', css: 'button', label: 'Buttons', description: 'Button text' },
	{
		role: 'input',
		css: 'input',
		label: 'Inputs',
		description: 'Text inside fields, search and dropdowns',
	},
];

/** Allowed range of a text-role multiplier. */
export const TEXT_SCALE_MIN = 0.75;
export const TEXT_SCALE_MAX = 1.5;

export interface ThemeRecord {
	id: string;
	name: string;
	mode: 'dark' | 'light';
	config: ThemeConfig;
	isDefault: boolean;
	createdBy: string | null;
	createdAt: string;
	updatedAt: string;
}

export const DEFAULT_DARK_CONFIG: ThemeConfig = {
	accentColor: '#06b6d4',
	pageBg: '#050709',
	panelBg: '#090b12',
	hoverBg: '#161b27',
	labelColor: '#d8dee9',
	textColor: '#d8dee9',
	buttonBg: '#06b6d4',
	buttonText: '#050709',
	hoverText: '#d8dee9',
	inputBg: '#10141e',
	inputText: '#d8dee9',
	itemSpacing: 'normal',
	itemRadius: 3,
	cardBorder: { width: 1, color: '#788cb4', opacity: 0.07 },
	disableHover: false,
	textScale: 1.0,
};

export const DEFAULT_LIGHT_CONFIG: ThemeConfig = {
	accentColor: '#0891b2',
	pageBg: '#f8fafc',
	panelBg: '#ffffff',
	hoverBg: '#edf1f6',
	labelColor: '#111827',
	textColor: '#111827',
	buttonBg: '#0891b2',
	buttonText: '#ffffff',
	hoverText: '#111827',
	inputBg: '#f7f8fa',
	inputText: '#111827',
	itemSpacing: 'normal',
	itemRadius: 3,
	cardBorder: { width: 1, color: '#94a3b8', opacity: 0.15 },
	disableHover: false,
	textScale: 1.0,
};

export function validateThemeConfig(obj: unknown): obj is ThemeConfig {
	if (!obj || typeof obj !== 'object') return false;
	const c = obj as Record<string, unknown>;
	return (
		typeof c.accentColor === 'string' &&
		typeof c.pageBg === 'string' &&
		typeof c.panelBg === 'string' &&
		typeof c.itemSpacing === 'string' &&
		typeof c.itemRadius === 'number' &&
		typeof c.cardBorder === 'object' &&
		typeof c.disableHover === 'boolean' &&
		typeof c.textScale === 'number'
	);
}
