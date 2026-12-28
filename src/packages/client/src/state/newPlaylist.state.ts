import { type EntityRef, entityMediaKind } from '@mu/shared';
import { signal } from '@preact/signals';
import type { Playlist, PlaylistKind } from '@/services/playlists.service';

export interface NewPlaylistRequest {
	/** Item to add to the playlist once it is created. */
	entity?: EntityRef;
	/** Remote-server movie metadata (movies from a federated server). */
	remoteInfo?: { title: string; posterUrl?: string; serverId: string };
	kind: PlaylistKind;
	resolve: (playlist: Playlist | null) => void;
}

/** The open "New Playlist" request, rendered by `NewPlaylistModal` (app root). */
export const newPlaylistRequest = signal<NewPlaylistRequest | null>(null);

/**
 * Open the New Playlist modal. Resolves with the created playlist (the entity,
 * if given, is already added to it), or null when cancelled.
 */
export function openNewPlaylist(opts: {
	entity?: EntityRef;
	remoteInfo?: NewPlaylistRequest['remoteInfo'];
	kind?: PlaylistKind;
}): Promise<Playlist | null> {
	newPlaylistRequest.value?.resolve(null);
	return new Promise((resolve) => {
		newPlaylistRequest.value = {
			entity: opts.entity,
			remoteInfo: opts.remoteInfo,
			kind:
				opts.kind ??
				(opts.entity ? (entityMediaKind(opts.entity.type) ?? 'video') : 'video'),
			resolve,
		};
	});
}
