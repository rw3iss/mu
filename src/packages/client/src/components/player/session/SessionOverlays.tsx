import { useEffect } from 'preact/hooks';
import { ChatPopups } from './ChatPopups';
import { SessionChatWindow } from './SessionChatWindow';
import { SessionSettingsPanel } from './SessionSettingsPanel';
import { SpeakingIndicator } from './SpeakingIndicator';
import { startSessionVoiceReactions } from './session-voice-reactions';
import { VoiceAudioPanel } from './VoiceAudioPanel';

/**
 * In-player Shared Sessions overlays: the slide-in panels, chat window, chat
 * pop-ups and speaking indicator. Each child self-gates on its own signal, so
 * this is inert when there's no active session / open panel. Rendered by
 * GlobalPlayer; all children are fixed/portal-positioned so tree location is
 * irrelevant to both full and split player modes. Also runs the voice
 * reactions (movie ducking + auto-subtitles while a peer talks).
 *
 * The lifecycle MODALS (invite / accept / leave / end) live in
 * {@link SessionModals}, mounted at the app root so they can appear even when
 * the player is idle (e.g. an invite arriving while browsing the library).
 */
export function SessionOverlays() {
	useEffect(() => startSessionVoiceReactions(), []);
	return (
		<>
			<SessionSettingsPanel />
			<VoiceAudioPanel />
			<SessionChatWindow />
			<ChatPopups />
			<SpeakingIndicator />
		</>
	);
}
