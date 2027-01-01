import type { EntityRef } from '@mu/shared';
import { useCallback, useEffect, useState } from 'preact/hooks';
import {
	AttachedImage,
	AttachImageButton,
	AttachmentPreview,
	type ImageAttachmentState,
	useImageAttachment,
} from '@/components/common/ImageAttachment';
import { commentsService, type MovieComment } from '@/services/comments.service';
import { currentUser } from '@/state/auth.state';
import {
	addComment,
	type CommentTarget,
	commentKey,
	deleteComment,
	editComment,
	loadComments,
	movieComments,
	reactToComment,
} from '@/state/comments.state';
import { jumpToCommentTime } from '@/state/globalPlayer.state';
import { currentTrack, playTrackAt } from '@/state/musicPlayer.state';
import { notifyError } from '@/state/notifications.state';
import { currentTime } from '@/state/player.state';
import { relativeTime } from '@/utils/time-format';
import styles from './CommentsPanel.module.scss';
import { openEmojiPicker } from './EmojiPicker';

interface CommentsPanelProps {
	/** Legacy alias for `entity: { type: 'movie', id }`. */
	movieId?: string;
	/**
	 * Any commentable entity (movie, artist, album, track). Named `entity`
	 * rather than `ref` because Preact reserves the `ref` prop.
	 */
	entity?: EntityRef;
	/** Seek the player to a comment's time when its timestamp is clicked. */
	onSeek?: (timeSeconds: number) => void;
}

/** Upload the pending attachment (if any) and return its URL. */
async function uploadAttachment(att: ImageAttachmentState): Promise<string | undefined> {
	return att.file ? commentsService.uploadImage(att.file) : undefined;
}

function fmtTime(t: number): string {
	const s = Math.max(0, Math.floor(t));
	const m = Math.floor(s / 60);
	return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Reusable comments viewer: entry form on top, one-level threaded list with
 * reply / edit (author) / delete (author) / emoji reactions. Reads the shared
 * comments state so every mounted surface updates together.
 */
export function CommentsPanel({ movieId, entity, onSeek }: CommentsPanelProps) {
	// Movies normalise to their bare id (legacy cache key + timestamp seeking).
	const target: CommentTarget = entity
		? entity.type === 'movie'
			? entity.id
			: entity
		: (movieId ?? '');
	const key = commentKey(target);
	const comments = movieComments.value[key] ?? null;
	const [draft, setDraft] = useState('');
	const [busy, setBusy] = useState(false);
	// Movies and tracks anchor comments to a playback time; others render plain.
	const trackId = entity?.type === 'track' ? entity.id : null;
	const timed = typeof target === 'string' || trackId !== null;
	// A track comment can be pinned to the current position while that track plays.
	const trackPlaying = trackId !== null && currentTrack.value?.track.id === trackId;
	const [atTime, setAtTime] = useState(true);
	const attachment = useImageAttachment();

	useEffect(() => {
		if (!key) return;
		loadComments(target).catch(() => {});
	}, [key]);

	const submit = useCallback(async () => {
		const t = draft.trim();
		if ((!t && !attachment.file) || busy) return;
		setBusy(true);
		try {
			const imageUrl = await uploadAttachment(attachment);
			await addComment(target, {
				text: t,
				imageUrl,
				timeSeconds: trackPlaying && atTime ? Math.floor(currentTime.value) : undefined,
			});
			setDraft('');
			attachment.clear();
		} catch (err) {
			notifyError((err as Error)?.message || 'Failed to add comment');
		} finally {
			setBusy(false);
		}
	}, [draft, busy, key, trackPlaying, atTime, attachment.file]);

	return (
		<div class={styles.panel}>
			<div
				class={`${styles.entry} ${attachment.dragging ? styles.dropping : ''}`}
				onDragOver={attachment.onDragOver}
				onDragLeave={attachment.onDragLeave}
				onDrop={attachment.onDrop}
			>
				<textarea
					class={styles.textarea}
					rows={2}
					maxLength={2000}
					placeholder="Add a comment…"
					value={draft}
					onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)}
					onPaste={attachment.onPaste}
					onKeyDown={(e: KeyboardEvent) => {
						if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit();
					}}
				/>
				<AttachmentPreview attachment={attachment} />
				{trackPlaying && (
					<label class={styles.atTime} title="Pin the comment to the current position">
						<input
							type="checkbox"
							checked={atTime}
							onChange={(e) => setAtTime((e.target as HTMLInputElement).checked)}
						/>
						at {fmtTime(currentTime.value)}
					</label>
				)}
				<div class={styles.entryActions}>
					<AttachImageButton attachment={attachment} disabled={busy} />
					<button
						class={styles.submitBtn}
						disabled={busy || (!draft.trim() && !attachment.file)}
						onClick={submit}
					>
						Comment
					</button>
				</div>
			</div>

			{comments === null ? (
				<div class={styles.empty}>Loading…</div>
			) : comments.length === 0 ? null : (
				<ul class={styles.list}>
					{comments.map((c) => (
						<CommentItem
							key={c.id}
							target={target}
							timed={timed}
							comment={c}
							onSeek={onSeek}
							depth={0}
						/>
					))}
				</ul>
			)}
		</div>
	);
}

function CommentItem({
	target,
	timed,
	comment,
	onSeek,
	depth,
}: {
	target: CommentTarget;
	timed: boolean;
	comment: MovieComment;
	onSeek?: (t: number) => void;
	/** Nesting level (0 = top). Drives indent (capped) + recursion. */
	depth: number;
}) {
	const me = currentUser.value?.id;
	const mine = me === comment.userId;
	const replyCount = comment.replies?.length ?? 0;
	const [replying, setReplying] = useState(false);
	const [collapsed, setCollapsed] = useState(false);
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState('');
	const [busy, setBusy] = useState(false);
	const replyAttachment = useImageAttachment();

	const act = useCallback(
		async (fn: () => Promise<unknown>) => {
			if (busy) return;
			setBusy(true);
			try {
				await fn();
				setReplying(false);
				setEditing(false);
				setDraft('');
			} catch (err) {
				notifyError((err as Error)?.message || 'Action failed');
			} finally {
				setBusy(false);
			}
		},
		[busy],
	);

	const openReactions = useCallback(
		(e: Event) => {
			openEmojiPicker({
				anchor: e.currentTarget as HTMLElement,
				onPick: (emoji) => {
					reactToComment(target, comment.id, emoji).catch(() =>
						notifyError('Failed to react'),
					);
				},
			});
		},
		[target, comment.id],
	);

	return (
		<li id={`comment-${comment.id}`} class={`${styles.item} ${depth > 0 ? styles.reply : ''}`}>
			<div class={styles.itemHead}>
				<span class={styles.author}>{comment.authorName}</span>
				{timed && comment.timeSeconds != null && (
					<button
						class={styles.timeChip}
						onClick={() =>
							onSeek
								? onSeek(comment.timeSeconds!)
								: typeof target === 'string'
									? jumpToCommentTime(target, comment.timeSeconds!)
									: void playTrackAt(target.id, comment.timeSeconds!)
						}
						title="Jump to this time"
					>
						{fmtTime(comment.timeSeconds)}
					</button>
				)}
				<span class={styles.when} title={new Date(comment.createdAt).toLocaleString()}>
					{relativeTime(comment.createdAt)}
					{comment.edited ? ' · edited' : ''}
				</span>
			</div>

			{editing ? (
				<div class={styles.inlineForm}>
					<textarea
						class={styles.textarea}
						rows={2}
						value={draft}
						onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)}
					/>
					<div class={styles.inlineActions}>
						<button class={styles.linkBtn} onClick={() => setEditing(false)}>
							Cancel
						</button>
						<button
							class={styles.submitBtn}
							disabled={busy || !draft.trim()}
							onClick={() =>
								act(() => editComment(target, comment.id, { text: draft.trim() }))
							}
						>
							Save
						</button>
					</div>
				</div>
			) : (
				<>
					{comment.text && <p class={styles.text}>{comment.text}</p>}
					{comment.imageUrl && <AttachedImage src={comment.imageUrl} />}
				</>
			)}

			<div class={styles.itemActions}>
				{comment.reactions.map((r) => (
					<button
						key={r.emoji}
						class={`${styles.reactionPill} ${r.mine ? styles.reactionMine : ''}`}
						onClick={() => reactToComment(target, comment.id, r.emoji).catch(() => {})}
					>
						{r.emoji} {r.count}
					</button>
				))}
				<button class={styles.linkBtn} onClick={openReactions} title="React">
					🙂+
				</button>
				<button
					class={styles.linkBtn}
					onClick={() => {
						setReplying(!replying);
						setDraft('');
					}}
				>
					Reply
				</button>
				{mine && !editing && (
					<button
						class={styles.linkBtn}
						onClick={() => {
							setDraft(comment.text);
							setEditing(true);
						}}
					>
						Edit
					</button>
				)}
				{mine && (
					<button
						class={`${styles.linkBtn} ${styles.danger}`}
						disabled={busy}
						onClick={() => act(() => deleteComment(target, comment.id))}
					>
						Delete
					</button>
				)}
			</div>

			{replying && (
				<div class={styles.inlineForm}>
					<textarea
						class={styles.textarea}
						rows={2}
						placeholder={`Reply to ${comment.authorName}…`}
						value={draft}
						onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)}
						onPaste={replyAttachment.onPaste}
						onDragOver={replyAttachment.onDragOver}
						onDragLeave={replyAttachment.onDragLeave}
						onDrop={replyAttachment.onDrop}
					/>
					<AttachmentPreview attachment={replyAttachment} />
					<div class={styles.inlineActions}>
						<AttachImageButton attachment={replyAttachment} disabled={busy} />
						<button class={styles.linkBtn} onClick={() => setReplying(false)}>
							Cancel
						</button>
						<button
							class={styles.submitBtn}
							disabled={busy || (!draft.trim() && !replyAttachment.file)}
							onClick={() =>
								act(async () => {
									const imageUrl = await uploadAttachment(replyAttachment);
									await addComment(target, {
										text: draft.trim(),
										parentId: comment.id,
										imageUrl,
									});
									replyAttachment.clear();
								})
							}
						>
							Reply
						</button>
					</div>
				</div>
			)}

			{replyCount > 0 && (
				<>
					<button class={styles.replyToggle} onClick={() => setCollapsed((c) => !c)}>
						{collapsed ? '▸' : '▾'} {replyCount}{' '}
						{replyCount === 1 ? 'reply' : 'replies'}
					</button>
					{!collapsed && (
						<ul class={`${styles.replies} ${depth + 1 > 3 ? styles.repliesFlat : ''}`}>
							{comment.replies!.map((r) => (
								<CommentItem
									key={r.id}
									target={target}
									timed={timed}
									comment={r}
									onSeek={onSeek}
									depth={depth + 1}
								/>
							))}
						</ul>
					)}
				</>
			)}
		</li>
	);
}
