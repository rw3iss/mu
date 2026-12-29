export function formatDuration(seconds: number): string {
	const h = Math.floor(seconds / 3600);
	const m = Math.floor((seconds % 3600) / 60);
	const s = Math.floor(seconds % 60);
	if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
	return `${m}:${s.toString().padStart(2, '0')}`;
}

export function formatFileSize(bytes: number): string {
	if (bytes === 0) return '0 B';
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	const i = Math.floor(Math.log(bytes) / Math.log(1024));
	return `${(bytes / 1024 ** i).toFixed(i > 0 ? 1 : 0)} ${units[i]}`;
}

export function formatDate(iso: string): string {
	return new Date(iso).toLocaleDateString('en-US', {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
	});
}

export function formatRelativeTime(iso: string): string {
	const diff = Date.now() - new Date(iso).getTime();
	const seconds = Math.floor(diff / 1000);
	if (seconds < 60) return 'just now';
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.floor(hours / 24);
	if (days < 30) return `${days}d ago`;
	return formatDate(iso);
}

export function clamp(value: number, min: number, max: number): number {
	return Math.min(Math.max(value, min), max);
}

export function slugify(text: string): string {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/(^-|-$)/g, '');
}

export function nowISO(): string {
	return new Date().toISOString();
}

export function ratingColor(rating: number): string {
	if (rating < 4) return '#e74c3c';
	if (rating < 6) return '#f39c12';
	if (rating < 8) return '#2ecc71';
	return '#f1c40f';
}

export function paginationDefaults(query: { page?: number; pageSize?: number }) {
	const page = Math.max(1, query.page ?? 1);
	const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 24));
	const offset = (page - 1) * pageSize;
	return { page, pageSize, offset };
}

/** Letters that NFKD does not split into base + accent. */
const SLUG_FOLD: Record<string, string> = {
	ø: 'o',
	æ: 'ae',
	œ: 'oe',
	ß: 'ss',
	đ: 'd',
	ð: 'd',
	ł: 'l',
	þ: 'th',
	ı: 'i',
};

/**
 * URL slug for a person name (`name:<slug>` person keys). Accents are
 * folded to their base letter — "Alejandro G. Iñárritu" →
 * "alejandro-g-inarritu" — so non-ASCII names keep every letter.
 * Server and client must share this function: the key is built on both.
 */
export function slugifyPersonName(name: string): string {
	return name
		.toLowerCase()
		.normalize('NFKD')
		.replace(/\p{M}+/gu, '')
		.replace(/[øæœßđðłþı]/g, (c) => SLUG_FOLD[c] ?? c)
		.trim()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 80);
}
export * from './markdown.js';
