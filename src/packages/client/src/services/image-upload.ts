import { CHAT_IMAGE_MAX_BYTES, CHAT_IMAGE_MIME_TYPES } from '@mu/shared';

/**
 * Client side of chat / comment image attachments (GIF, PNG, JPEG, WebP, at
 * most 8 MB). The server re-checks the type by magic bytes; this check only
 * gives a fast, friendly error.
 */

/** Returns an error message, or null when the file can be attached. */
export function validateAttachmentImage(file: File): string | null {
	if (!(CHAT_IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) {
		return 'Only GIF, PNG, JPEG or WebP images can be attached.';
	}
	if (file.size > CHAT_IMAGE_MAX_BYTES) {
		return `Image is too large (max ${Math.round(CHAT_IMAGE_MAX_BYTES / (1024 * 1024))} MB).`;
	}
	return null;
}

/** The first attachable image in a paste / drop `DataTransfer`, if any. */
export function imageFromDataTransfer(dt: DataTransfer | null): File | null {
	if (!dt) return null;
	for (const f of Array.from(dt.files ?? [])) {
		if (f.type.startsWith('image/')) return f;
	}
	for (const item of Array.from(dt.items ?? [])) {
		if (item.kind === 'file' && item.type.startsWith('image/')) {
			const f = item.getAsFile();
			if (f) return f;
		}
	}
	return null;
}

/** `accept` attribute for the attachment file picker. */
export const ATTACHMENT_ACCEPT = CHAT_IMAGE_MIME_TYPES.join(',');

/**
 * POST one image file (multipart, field `file`) to an API path and return the
 * JSON reply. `api` is JSON-only, so this uses fetch directly (same as the
 * avatar upload).
 */
export async function uploadImageFile<T>(path: string, file: File): Promise<T> {
	const form = new FormData();
	form.append('file', file);
	const token = localStorage.getItem('mu_token');
	const res = await fetch(`/api/v1${path}`, {
		method: 'POST',
		headers: token ? { Authorization: `Bearer ${token}` } : {},
		body: form,
		credentials: 'include',
	});
	if (!res.ok) {
		const body = await res.json().catch(() => ({}) as Record<string, unknown>);
		throw new Error((body as { message?: string }).message || `Upload failed: ${res.status}`);
	}
	return res.json() as Promise<T>;
}
