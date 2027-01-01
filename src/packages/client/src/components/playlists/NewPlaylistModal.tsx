import { api } from '@/services/api';
import type { Playlist } from '@/services/playlists.service';
import { newPlaylistRequest } from '@/state/newPlaylist.state';
import { notifyError, notifySuccess } from '@/state/notifications.state';
import {
	addEntityToPlaylist,
	addMovieToPlaylist,
	ensurePlaylistsLoaded,
	invalidatePlaylists,
} from '@/state/playlists.state';
import { PlaylistFormModal, type PlaylistFormValues } from './PlaylistFormModal';

/**
 * App-level host for the "New Playlist…" menu option (movie card menu, movie
 * page Playlists section). Creates the playlist, then adds the requesting item.
 */
export function NewPlaylistModal() {
	const req = newPlaylistRequest.value;

	const close = () => {
		req?.resolve(null);
		newPlaylistRequest.value = null;
	};

	const submit = async (values: PlaylistFormValues) => {
		if (!req) return;
		let created: Playlist;
		try {
			created = await api.post<Playlist>('/playlists', { ...values, kind: req.kind });
		} catch (err) {
			notifyError('Failed to create playlist');
			throw err;
		}
		invalidatePlaylists();
		await ensurePlaylistsLoaded().catch(() => []);
		if (req.entity) {
			// One toast: success only when the item was added too.
			try {
				if (req.entity.type === 'movie' && req.remoteInfo) {
					await addMovieToPlaylist(created.id, req.entity.id, req.remoteInfo);
				} else {
					await addEntityToPlaylist(created.id, req.entity);
				}
				notifySuccess(`Created ${created.name} and added to it`);
			} catch {
				notifyError(`Created ${created.name}, but failed to add the item`);
			}
		} else {
			notifySuccess(`Created ${created.name}`);
		}
		req.resolve(created);
		newPlaylistRequest.value = null;
	};

	return (
		<PlaylistFormModal
			isOpen={!!req}
			onClose={close}
			title="New Playlist"
			submitLabel="Create"
			onSubmit={submit}
		/>
	);
}
