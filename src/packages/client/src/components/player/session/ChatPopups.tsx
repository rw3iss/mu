import { createPortal } from 'preact/compat';
import { Avatar } from '@/components/common/Avatar';
import { isFullscreen } from '@/state/player.state';
import {
	activeSession,
	chatImageOverlay,
	chatPopups,
	chatPopupsEnabled,
	sessionMembers,
	sessionSettings,
	showChatWindow,
	toggleChatWindow,
} from '@/state/shared-session.state';
import styles from './ChatPopups.module.scss';

/**
 * Portal target: the fullscreen element when the player is fullscreen (a
 * body-level portal is invisible then), else body.
 */
function portalTarget(): Element {
	// Read the signal so fullscreen changes re-render into the right host.
	void isFullscreen.value;
	return document.fullscreenElement ?? document.body;
}

/**
 * New session chat messages as brief pop-ups over the player while the chat
 * window is closed (or the player is fullscreen): sender avatar + name + text,
 * newest at the bottom, max 3, auto-dismissed by the service after ~6s. Click
 * opens the chat. Also renders a chat image large over the movie for ~5s
 * (the "show over the movie" option). Both are per-user toggles in Session
 * Settings → My Settings.
 */
export function ChatPopups() {
	if (!activeSession.value || !sessionSettings.value.enableChat) return null;
	const popups = chatPopupsEnabled.value ? chatPopups.value : [];
	const overlay = chatImageOverlay.value;
	const chatVisible = showChatWindow.value && !isFullscreen.value;
	const shown = chatVisible ? [] : popups;
	if (shown.length === 0 && !overlay) return null;

	const avatarFor = (userId: string) =>
		sessionMembers.value.find((m) => m.userId === userId)?.avatarUrl ?? null;

	const openChat = () => {
		chatPopups.value = [];
		if (!showChatWindow.value) toggleChatWindow();
	};

	return createPortal(
		<>
			{shown.length > 0 && (
				<div
					class={styles.stack}
					role="log"
					aria-live="polite"
					aria-label="New chat messages"
				>
					{shown.map((m) => (
						<button
							key={m.id}
							type="button"
							class={styles.popup}
							onClick={openChat}
							title="Open chat"
						>
							<Avatar name={m.name} src={avatarFor(m.userId)} size={28} />
							<span class={styles.body}>
								<span class={styles.name}>{m.name}</span>
								<span class={styles.text}>{m.text || 'Sent an image'}</span>
							</span>
							{m.imageUrl && (
								<img src={m.imageUrl} alt="" class={styles.thumb} loading="lazy" />
							)}
						</button>
					))}
				</div>
			)}
			{overlay?.imageUrl && (
				<button
					type="button"
					class={styles.overlay}
					onClick={() => {
						chatImageOverlay.value = null;
					}}
					aria-label={`Image from ${overlay.name}. Click to dismiss.`}
				>
					<img src={overlay.imageUrl} alt="" class={styles.overlayImg} />
					<span class={styles.overlayCaption}>{overlay.name}</span>
				</button>
			)}
		</>,
		portalTarget(),
	);
}
