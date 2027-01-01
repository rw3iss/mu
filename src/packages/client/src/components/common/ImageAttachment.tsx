import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '@/components/common/Icon';
import {
	ATTACHMENT_ACCEPT,
	imageFromDataTransfer,
	validateAttachmentImage,
} from '@/services/image-upload';
import { notifyError } from '@/state/notifications.state';
import styles from './ImageAttachment.module.scss';

/**
 * Image attachments for message/comment composers (GIF, PNG, JPEG, WebP,
 * ≤ 8 MB): file picker, clipboard paste and drag-drop all feed one pending
 * file with a local preview. The composer uploads it on send (its own
 * endpoint) and calls `clear()`.
 *
 *   const att = useImageAttachment();
 *   <textarea onPaste={att.onPaste} … />
 *   <div onDragOver={att.onDragOver} onDrop={att.onDrop}>…</div>
 *   <AttachImageButton attachment={att} />
 *   <AttachmentPreview attachment={att} />
 */
export interface ImageAttachmentState {
	file: File | null;
	previewUrl: string | null;
	/** True while a drag with an image hovers the drop zone. */
	dragging: boolean;
	set(file: File | null): void;
	clear(): void;
	onPaste(e: ClipboardEvent): void;
	onDragOver(e: DragEvent): void;
	onDragLeave(e: DragEvent): void;
	onDrop(e: DragEvent): void;
}

export function useImageAttachment(): ImageAttachmentState {
	const [file, setFile] = useState<File | null>(null);
	const [previewUrl, setPreviewUrl] = useState<string | null>(null);
	const [dragging, setDragging] = useState(false);

	// One object URL per file; revoke on change/unmount.
	useEffect(() => {
		if (!file) {
			setPreviewUrl(null);
			return;
		}
		const url = URL.createObjectURL(file);
		setPreviewUrl(url);
		return () => URL.revokeObjectURL(url);
	}, [file]);

	const set = (f: File | null) => {
		if (!f) {
			setFile(null);
			return;
		}
		const err = validateAttachmentImage(f);
		if (err) {
			notifyError(err);
			return;
		}
		setFile(f);
	};

	return {
		file,
		previewUrl,
		dragging,
		set,
		clear: () => setFile(null),
		onPaste: (e) => {
			const f = imageFromDataTransfer(e.clipboardData);
			if (!f) return; // plain-text paste proceeds normally
			e.preventDefault();
			set(f);
		},
		onDragOver: (e) => {
			if (!e.dataTransfer?.types?.includes('Files')) return;
			e.preventDefault();
			setDragging(true);
		},
		onDragLeave: () => setDragging(false),
		onDrop: (e) => {
			setDragging(false);
			const f = imageFromDataTransfer(e.dataTransfer);
			if (!f) return;
			e.preventDefault();
			set(f);
		},
	};
}

/** Icon button that opens the file picker for an attachment. */
export function AttachImageButton({
	attachment,
	class: cls = '',
	disabled,
}: {
	attachment: ImageAttachmentState;
	class?: string;
	disabled?: boolean;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	return (
		<>
			<button
				type="button"
				class={`${styles.attachBtn} ${cls}`}
				onClick={() => inputRef.current?.click()}
				disabled={disabled}
				aria-label="Attach image"
				title="Attach image (GIF, PNG, JPEG, WebP — or paste / drop one)"
			>
				<Icon name="image" size={16} />
			</button>
			<input
				ref={inputRef}
				type="file"
				accept={ATTACHMENT_ACCEPT}
				class={styles.hiddenInput}
				tabIndex={-1}
				onChange={(e) => {
					const input = e.target as HTMLInputElement;
					attachment.set(input.files?.[0] ?? null);
					input.value = '';
				}}
			/>
		</>
	);
}

/** Thumbnail of the pending attachment with a remove button. */
export function AttachmentPreview({ attachment }: { attachment: ImageAttachmentState }) {
	if (!attachment.previewUrl) return null;
	return (
		<div class={styles.preview}>
			<img src={attachment.previewUrl} alt="Attachment to send" class={styles.previewImg} />
			<button
				type="button"
				class={styles.removeBtn}
				onClick={attachment.clear}
				aria-label="Remove image"
			>
				<Icon name="x" size={12} />
			</button>
		</div>
	);
}

/**
 * An attached image shown inline in a message/comment (capped size, rounded).
 * Click opens the full image in a new tab.
 */
export function AttachedImage({ src, class: cls = '' }: { src: string; class?: string }) {
	return (
		<a
			href={src}
			target="_blank"
			rel="noopener noreferrer"
			class={`${styles.attached} ${cls}`}
			title="Open full image"
		>
			<img src={src} alt="Attachment" loading="lazy" class={styles.attachedImg} />
		</a>
	);
}
