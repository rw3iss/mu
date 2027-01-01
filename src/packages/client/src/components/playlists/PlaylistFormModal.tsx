import { useEffect, useId, useState } from 'preact/hooks';
import { Button } from '@/components/common/Button';
import { Modal } from '@/components/common/Modal';
import { Switch } from '@/components/common/Switch';
import styles from './PlaylistFormModal.module.scss';

export interface PlaylistFormValues {
	name: string;
	description: string;
	isPublic: boolean;
	publicEdit: boolean;
}

export interface PlaylistFormModalProps {
	isOpen: boolean;
	onClose: () => void;
	/** e.g. "Edit Playlist" / "New Playlist". */
	title: string;
	/** Submit button label (default "Save"). */
	submitLabel?: string;
	/** Values the form starts from each time it opens. */
	initial?: Partial<PlaylistFormValues>;
	/** Persist the values. Throw to keep the modal open (caller shows the error). */
	onSubmit: (values: PlaylistFormValues) => Promise<void>;
}

/**
 * Playlist details form (name, description, Public View, Public Edit) in a
 * modal. Shared by Create (Playlists page), Edit (Playlist page) and the
 * "New Playlist…" option of the movie playlist menus.
 */
export function PlaylistFormModal({
	isOpen,
	onClose,
	title,
	submitLabel = 'Save',
	initial,
	onSubmit,
}: PlaylistFormModalProps) {
	const [name, setName] = useState('');
	const [description, setDescription] = useState('');
	const [isPublic, setIsPublic] = useState(false);
	const [publicEdit, setPublicEdit] = useState(false);
	const [saving, setSaving] = useState(false);
	const uid = useId();
	const ids = {
		name: `${uid}-name`,
		description: `${uid}-description`,
		viewLabel: `${uid}-view-label`,
		viewHint: `${uid}-view-hint`,
		editLabel: `${uid}-edit-label`,
		editHint: `${uid}-edit-hint`,
	};

	useEffect(() => {
		if (!isOpen) return;
		setName(initial?.name ?? '');
		setDescription(initial?.description ?? '');
		setIsPublic(!!initial?.isPublic);
		setPublicEdit(!!initial?.publicEdit);
		setSaving(false);
	}, [isOpen]);

	const handleSubmit = async (e: Event) => {
		e.preventDefault();
		if (!name.trim() || saving) return;
		setSaving(true);
		try {
			await onSubmit({
				name: name.trim(),
				description: description.trim(),
				// Public Edit implies Public View.
				isPublic: isPublic || publicEdit,
				publicEdit,
			});
		} catch {
			// Caller reports the error; keep the form open.
		} finally {
			setSaving(false);
		}
	};

	return (
		<Modal isOpen={isOpen} onClose={onClose} title={title} size="md">
			<form onSubmit={handleSubmit} class={styles.form}>
				<div class={styles.field}>
					<label class={styles.label} for={ids.name}>
						Name
					</label>
					<input
						id={ids.name}
						type="text"
						value={name}
						onInput={(e) => setName((e.target as HTMLInputElement).value)}
						placeholder="Playlist name"
						class={styles.input}
						autoFocus
						required
					/>
				</div>
				<div class={styles.field}>
					<label class={styles.label} for={ids.description}>
						Description
					</label>
					<textarea
						id={ids.description}
						value={description}
						onInput={(e) => setDescription((e.target as HTMLTextAreaElement).value)}
						placeholder="Optional description"
						rows={3}
						class={`${styles.input} ${styles.textarea}`}
					/>
				</div>
				<div class={styles.publicRow}>
					<div class={styles.publicInfo}>
						<span class={styles.label} id={ids.viewLabel}>
							Public View
						</span>
						<span class={styles.publicHint} id={ids.viewHint}>
							Members can view it.
						</span>
					</div>
					<Switch
						checked={isPublic || publicEdit}
						disabled={publicEdit}
						onChange={setIsPublic}
						ariaLabelledby={ids.viewLabel}
						ariaDescribedby={ids.viewHint}
						title={publicEdit ? 'Public Edit implies Public View' : undefined}
					/>
				</div>
				<div class={styles.publicRow}>
					<div class={styles.publicInfo}>
						<span class={styles.label} id={ids.editLabel}>
							Public Edit
						</span>
						<span class={styles.publicHint} id={ids.editHint}>
							Members can add and remove their own items.
						</span>
					</div>
					<Switch
						checked={publicEdit}
						onChange={(on) => {
							setPublicEdit(on);
							if (on) setIsPublic(true);
						}}
						ariaLabelledby={ids.editLabel}
						ariaDescribedby={ids.editHint}
					/>
				</div>
				<div class={styles.actions}>
					<Button variant="ghost" onClick={onClose}>
						Cancel
					</Button>
					<Button type="submit" variant="primary" loading={saving}>
						{submitLabel}
					</Button>
				</div>
			</form>
		</Modal>
	);
}
