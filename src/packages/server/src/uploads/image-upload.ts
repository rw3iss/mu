import { CHAT_IMAGE_MAX_BYTES } from '@mu/shared';
import { BadRequestException } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

/** Attachment image types we accept, detected from the file's magic bytes. */
export type AttachmentImageMime = 'image/gif' | 'image/png' | 'image/jpeg' | 'image/webp';

const EXT_BY_MIME: Record<AttachmentImageMime, string> = {
	'image/gif': 'gif',
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/webp': 'webp',
};

/**
 * Detect GIF / PNG / JPEG / WebP from the leading bytes. The client-supplied
 * MIME type is never trusted — a renamed HTML/SVG file must not be stored and
 * served back from `/uploads/` as an "image".
 */
export function sniffImageMime(buf: Buffer): AttachmentImageMime | null {
	if (buf.length < 12) return null;
	// GIF87a / GIF89a
	if (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a') {
		return 'image/gif';
	}
	// PNG: 89 50 4E 47 0D 0A 1A 0A
	if (
		buf[0] === 0x89 &&
		buf[1] === 0x50 &&
		buf[2] === 0x4e &&
		buf[3] === 0x47 &&
		buf[4] === 0x0d &&
		buf[5] === 0x0a &&
		buf[6] === 0x1a &&
		buf[7] === 0x0a
	) {
		return 'image/png';
	}
	// JPEG: FF D8 FF
	if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
	// WebP: "RIFF" .... "WEBP"
	if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
		return 'image/webp';
	}
	return null;
}

/** File extension for a sniffed attachment type. */
export function attachmentExt(mime: AttachmentImageMime): string {
	return EXT_BY_MIME[mime];
}

/**
 * Pattern for an attachment URL we issued under `/uploads/<subdir>/`. Used to
 * reject arbitrary (external / traversal) URLs in chat messages + comments.
 */
export function isOwnAttachmentUrl(url: unknown, subdir: string): url is string {
	if (typeof url !== 'string') return false;
	const re = new RegExp(`^/uploads/${subdir}/[0-9a-f-]{36}\\.(gif|png|jpg|webp)$`);
	return re.test(url);
}

/**
 * Read the first file part of a multipart request into memory, capped at
 * `maxBytes` (default {@link CHAT_IMAGE_MAX_BYTES}). Extra file parts are
 * drained. Throws 400 when there's no file or it is too large; the type check
 * is done by the caller via {@link sniffImageMime}.
 */
export async function readSingleFilePart(
	req: FastifyRequest,
	maxBytes = CHAT_IMAGE_MAX_BYTES,
): Promise<Buffer> {
	const parts = (req as unknown as { parts: () => AsyncIterable<any> }).parts();
	let file: Buffer | null = null;
	let tooLarge = false;
	for await (const part of parts) {
		if (part.type !== 'file') continue;
		if (file || tooLarge) {
			for await (const _ of part.file as AsyncIterable<Buffer>) void _;
			continue;
		}
		const chunks: Buffer[] = [];
		let size = 0;
		for await (const chunk of part.file as AsyncIterable<Buffer>) {
			size += chunk.length;
			if (size > maxBytes) {
				tooLarge = true;
				continue; // keep draining so the stream completes
			}
			chunks.push(chunk);
		}
		if (part.file.truncated) tooLarge = true;
		if (!tooLarge) file = Buffer.concat(chunks);
	}
	if (tooLarge) {
		throw new BadRequestException(
			`Image is too large (max ${Math.round(maxBytes / (1024 * 1024))} MB)`,
		);
	}
	if (!file || file.length === 0) throw new BadRequestException('No image file provided');
	return file;
}
