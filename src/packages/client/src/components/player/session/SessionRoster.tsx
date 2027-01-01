import { Avatar } from '@/components/common/Avatar';
import { currentUser } from '@/state/auth.state';
import {
	isMemberOnline,
	peerPresence,
	sessionMembers,
	sessionSettings,
	speakingUsers,
	voiceMuted,
} from '@/state/shared-session.state';
import { MicIcon, MicOffIcon } from './SessionIcons';
import styles from './SessionRoster.module.scss';

/**
 * Who is in the session: avatar + online dot (server-tracked socket presence),
 * speaking / muted mic icon, admin badge. Joined members first (online before
 * offline), then pending invites. `compact` renders an avatar strip (chat
 * header); the default is a list (session menu).
 */
export function SessionRoster({ compact = false }: { compact?: boolean }) {
	const me = currentUser.value?.id;
	const voice = sessionSettings.value.enableVoice;
	const speaking = new Set(speakingUsers.value);
	const presence = peerPresence.value;

	const rows = sessionMembers.value
		.map((m) => ({
			m,
			online: m.userId === me || (m.state === 'joined' && isMemberOnline(m.userId)),
		}))
		.sort((a, b) => {
			const rank = (r: typeof a) => (r.m.state !== 'joined' ? 2 : r.online ? 0 : 1);
			return rank(a) - rank(b);
		});
	if (rows.length === 0) return null;

	const onlineCount = rows.filter((r) => r.online && r.m.state === 'joined').length;

	if (compact) {
		return (
			<div
				class={styles.strip}
				role="list"
				aria-label={`${onlineCount} of ${rows.length} members online`}
			>
				{rows
					.filter((r) => r.m.state === 'joined')
					.map(({ m, online }) => (
						<span
							key={m.userId}
							role="listitem"
							class={`${styles.stripItem} ${speaking.has(m.userId) ? styles.speaking : ''}`}
							title={`${m.userId === me ? 'You' : m.name}${m.role === 'admin' ? ' (admin)' : ''} — ${online ? 'online' : 'offline'}`}
						>
							<Avatar name={m.name} src={m.avatarUrl} size={22} />
							<span class={`${styles.dot} ${online ? styles.online : ''}`} />
						</span>
					))}
			</div>
		);
	}

	return (
		<div class={styles.list}>
			<div class={styles.heading}>
				In session <span class={styles.count}>{onlineCount} online</span>
			</div>
			<ul class={styles.rows}>
				{rows.map(({ m, online }) => {
					const isMe = m.userId === me;
					const muted = isMe ? voiceMuted.value : !!presence[m.userId]?.muted;
					const talking = speaking.has(m.userId);
					const invited = m.state !== 'joined';
					return (
						<li key={m.userId} class={`${styles.row} ${invited ? styles.invited : ''}`}>
							<span class={styles.avatarWrap}>
								<Avatar name={m.name} src={m.avatarUrl} size={24} />
								<span
									class={`${styles.dot} ${online ? styles.online : ''}`}
									aria-hidden="true"
								/>
							</span>
							<span class={styles.name}>
								{isMe ? `${m.name} (you)` : m.name}
								<span class={styles.srOnly}>
									{invited ? ', invited' : online ? ', online' : ', offline'}
								</span>
							</span>
							{m.role === 'admin' && <span class={styles.badge}>Admin</span>}
							{invited && <span class={styles.pending}>Invited</span>}
							{voice && !invited && online && (
								<span
									class={`${styles.mic} ${talking ? styles.micTalking : ''} ${muted ? styles.micMuted : ''}`}
									title={muted ? 'Muted' : talking ? 'Talking' : 'Mic on'}
									role="img"
									aria-label={muted ? 'Muted' : talking ? 'Talking' : 'Mic on'}
								>
									{muted ? <MicOffIcon size={13} /> : <MicIcon size={13} />}
								</span>
							)}
						</li>
					);
				})}
			</ul>
		</div>
	);
}
