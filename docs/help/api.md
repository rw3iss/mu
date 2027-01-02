# Mu API Reference

All routes are under `<server>/api/v1`. Requests and responses use JSON unless a route says otherwise (multipart uploads, images, media files, HLS playlists, server-sent events). Send your credential on every request that is not public as `Authorization: Bearer <token>`. The token can be a login token, a personal API token (`mu_pat_…`) or an app token (`mu_app_…`).

A token's rights are the user's current role limited to the token's scopes: `library:read`, `stream`, `user:read`, `user:write`, `media:write`, `admin`. A password login has no scope limit. Each endpoint below names the scope it needs; the user's role must also allow the action.

Errors are `{ "statusCode", "message", "error", "timestamp" }`. 401 means not signed in or an invalid token. 403 means a missing permission, or `{ "error": "insufficient_scope", "required": "<scope>" }`. 404 means not found (or a feature that is turned off). 429 means rate limited: wait, then retry.

Pagination uses `page` (starts at 1) and `pageSize`. Movie, history and rating lists default to 24 per page (maximum 100) and return `total`, `page`, `pageSize`, `totalPages`. Music lists default to 60 (maximum 200) and return `items`, `total`, `page`, `pageSize`. Notifications return `hasMore`. New to the API? Start with the [Developer Guide](/help/developers).

## Authentication

### `POST /api/v1/auth/login`
Sign in with a username and password. Returns a login token and also sets a session cookie.

**Scope:** none (public)

| Param | In | Type | Notes |
|---|---|---|---|
| username | body | string | Required |
| password | body | string | Required, at least 6 characters |

```json
{
  "user": { "id": "7c1e…", "username": "sam", "displayName": "Sam", "role": "viewer" },
  "accessToken": "eyJhbGciOi…"
}
```

### `POST /api/v1/auth/logout`
Record a logout and clear the session cookie.

**Scope:** `user:write`

```json
{ "success": true }
```

### `GET /api/v1/auth/me`
The signed-in user.

**Scope:** `library:read`

```json
{ "id": "7c1e…", "username": "sam", "displayName": "Sam", "email": "sam@example.com", "role": "viewer", "avatarUrl": null }
```

### `GET /api/v1/auth/whoami`
Who the credential belongs to, what kind it is and which scopes it has.

**Scope:** `library:read`

`auth` is `password`, `token` or `app`. `scopes` is `null` for a password session (full role rights).

```json
{
  "user": { "id": "7c1e…", "username": "sam", "displayName": "Sam", "role": "viewer" },
  "auth": "token",
  "scopes": ["library:read", "stream"],
  "token": { "id": "a91f…", "name": "Living room", "prefix": "mu_pat_Ab12", "expiresAt": null },
  "app": null
}
```

### `GET /api/v1/me/tokens`
List your personal API tokens.

**Scope:** `user:read`

```json
[
  { "id": "a91f…", "name": "Script", "prefix": "mu_pat_Ab12", "scopes": ["library:read"], "createdAt": "2026-12-01T10:00:00.000Z", "lastUsedAt": null, "expiresAt": null, "app": null }
]
```

### `POST /api/v1/me/tokens`
Create a personal API token. Needs a password session: a token cannot create tokens.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| name | body | string | Label for the token |
| scopes | body | string[] | Scopes to grant |
| expiresInDays | body | number or null | Optional; the server policy may cap it |

The `secret` is shown only once.

```json
{
  "token": { "id": "a91f…", "name": "Script", "prefix": "mu_pat_Ab12", "scopes": ["library:read"], "expiresAt": null },
  "secret": "mu_pat_…"
}
```

### `DELETE /api/v1/me/tokens/:id`
Revoke one of your tokens.

**Scope:** `user:write`

### `GET /api/v1/me/apps`
List the apps connected to your account.

**Scope:** `user:read`

```json
[
  {
    "app": { "id": "3b0d…", "clientId": "…", "name": "TV app", "description": null, "homepageUrl": null, "iconUrl": null, "official": false },
    "tokens": [{ "id": "e55a…", "name": "Bedroom TV", "prefix": "mu_app_Xy34", "scopes": ["library:read", "stream"], "createdAt": "2026-12-01T10:00:00.000Z", "lastUsedAt": null }]
  }
]
```

### `DELETE /api/v1/me/apps/:appId`
Revoke all of that app's tokens for your account.

**Scope:** `user:write`

### `POST /api/v1/apps/device/code`
Start device pairing (for TVs and other devices without a keyboard). Show `userCode` and `verificationUri` to the user, then poll for the token.

**Scope:** none (public)

| Param | In | Type | Notes |
|---|---|---|---|
| clientId | body | string | Your app's public id (an admin registers the app) |
| scopes | body | string[] | Optional |
| deviceName | body | string | Optional, shown on the approval screen |

```json
{
  "deviceCode": "…",
  "userCode": "K7QF-2M9D",
  "verificationUri": "<server>/link",
  "verificationUriComplete": "<server>/link?code=K7QF-2M9D",
  "interval": 5,
  "expiresIn": 600
}
```

### `POST /api/v1/apps/device/token`
Poll for the app token. Wait `interval` seconds between calls.

**Scope:** none (public)

| Param | In | Type | Notes |
|---|---|---|---|
| deviceCode | body | string | From `apps/device/code` |

While waiting the server answers HTTP 400 with `{ "error": "authorization_pending" }`. Other values are `slow_down` (poll less often), `expired_token` and `access_denied`. On success:

```json
{
  "accessToken": "mu_app_…",
  "tokenType": "Bearer",
  "scopes": ["library:read", "stream"],
  "user": { "id": "7c1e…", "username": "sam", "displayName": "Sam", "role": "viewer" }
}
```

### `GET /api/v1/apps/device/lookup/:userCode`
What a pairing code is asking for. Used by the approval screen; needs a signed-in user.

**Scope:** `user:read`

```json
{
  "app": { "id": "3b0d…", "clientId": "…", "name": "TV app", "official": false },
  "scopes": ["library:read", "stream"],
  "deviceName": "Bedroom TV",
  "expiresAt": "2026-12-01T10:10:00.000Z"
}
```

### `POST /api/v1/apps/device/approve`
Approve a pairing code for your account.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| userCode | body | string | The code on the device |
| scopes | body | string[] | Optional, to grant fewer scopes |

### `POST /api/v1/apps/device/deny`
Reject a pairing code.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| userCode | body | string | The code on the device |

## Help docs

### `GET /api/v1/help`
List the help documents.

**Scope:** `library:read`

```json
[{ "slug": "developers", "title": "Developer Guide", "summary": "…" }]
```

### `GET /api/v1/help/:slug`
Read one help document.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| format | query | string | `json` (default shape below), `md` (`text/markdown`) or `html` (rendered HTML fragment) |

```json
{ "slug": "developers", "title": "Developer Guide", "markdown": "# Developer Guide…" }
```

## Movies

### `GET /api/v1/movies`
List the library, filtered, sorted and paginated.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| page, pageSize | query | number | Default 1 and 24; `pageSize` maximum 100 |
| search | query | string | Title search |
| genre | query | string | One genre or a comma-separated list. Exact label match, case is ignored. Provider aliases match too (`Science Fiction` also matches `Sci-Fi`) |
| genreMode | query | string | `or` (default) or `and` |
| yearFrom, yearTo | query | number | Release year range |
| minRating | query | number | Minimum IMDb rating, 0–10 |
| minVotes | query | number | Minimum IMDb vote count |
| minRuntime, maxRuntime | query | number | Minutes |
| maxRating | query | number | Rating below this value (exclusive); unrated movies never match |
| ratingSource | query | string | Rating that `minRating`/`maxRating` test: `imdb` (default), `tmdb`, `mu` |
| cast | query | string | Cast member: TMDB person id, or an exact name |
| castDepth | query | number | With `cast`: only the first N billed (5 = lead cast) |
| castName | query | string | With a numeric `cast`: also match cast entries that have no TMDB id and this exact name (case is ignored) |
| director, writer, studio, keyword | query | string | Exact name (case is ignored) |
| language, country | query | string | Codes, for example `en`, `US` |
| contentRating | query | string | Certification, for example `R` |
| resolution | query | string | Any file: `4k`, `1080p`, `720p`, `sd` |
| videoCodec, audioCodec | query | string | Any file, for example `av1`, `aac` |
| hdr | query | boolean | `true` = has an HDR file, `false` = none |
| addedFrom, addedTo | query | string | Date added, `YYYY`, `YYYY-MM` or `YYYY-MM-DD` (inclusive) |
| hideWatched, watchedOnly | query | boolean | Based on your history |
| showHidden | query | boolean | Include hidden movies |
| groupedOnly, excludeGrouped | query | boolean | Only, or never, members of a group |
| interleaveGroups | query | boolean | Mix group "stacks" into the page; adds `groups` |
| type | query | string | With `interleaveGroups`: comma list of `movie`, `series`, `collection` |
| sortBy | query | string | `addedAt` (default), `title`, `year`, `runtime`, `rating` (your rating), `fileSize` |
| sortOrder | query | string | `asc` or `desc` (default) |
| server | query | string | `local`, `all` or a remote server id |

```json
{
  "movies": [
    {
      "id": "0f3a…", "title": "The Matrix", "year": 1999, "overview": "…",
      "runtimeMinutes": 136, "posterUrl": "…", "thumbnailUrl": "…", "backdropUrl": "…",
      "contentRating": "R", "groupId": null, "addedAt": "2026-11-02T18:00:00.000Z",
      "rating": 0, "imdbRating": 8.7, "imdbVotes": 2100000, "rtRating": 83,
      "muRating": null, "watchPosition": 0, "durationSeconds": 8170, "watched": false
    }
  ],
  "total": 412, "hiddenCount": 3, "watchedCount": 57, "page": 1, "pageSize": 24, "totalPages": 18,
  "remoteServers": []
}
```

### `GET /api/v1/movies/search`
Quick title search, up to 50 results.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| q | query | string | Title text |

```json
{ "movies": [{ "id": "0f3a…", "title": "The Matrix", "year": 1999, "posterUrl": "…" }], "total": 1, "page": 1, "pageSize": 1 }
```

### `GET /api/v1/movies/recent`
Most recently added movies.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| limit | query | number | Default 20 |

```json
{ "movies": [{ "id": "0f3a…", "title": "The Matrix", "year": 1999, "addedAt": "…" }], "total": 1, "page": 1, "pageSize": 1 }
```

### `GET /api/v1/movies/genres`
All genre names in the library, normalized (`Sci-Fi` is listed as `Science Fiction`).

**Scope:** `library:read`

```json
["Action", "Comedy", "Drama"]
```

### `GET /api/v1/movies/directors`
Every director in the library with the number of movies they directed, most first. Use a name as the `director` filter of `GET /movies`.

**Scope:** `library:read`

```json
[{ "name": "Steven Spielberg", "count": 24 }]
```

### `GET /api/v1/movies/continue-watching`
Your unfinished movies, last watched first (up to 20).

**Scope:** `user:read`

```json
{
  "movies": [{ "id": "0f3a…", "title": "The Matrix", "posterUrl": "…", "watchPosition": 1260, "durationSeconds": 8170, "watchProgress": 0.154, "watchedAt": "…" }],
  "total": 1, "page": 1, "pageSize": 1
}
```

### `GET /api/v1/movies/trending`
What members of this server watched recently.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| limit | query | number | Default 20 |

```json
{ "movies": [{ "id": "0f3a…", "title": "The Matrix", "posterUrl": "…" }], "total": 1, "page": 1, "pageSize": 1 }
```

### `GET /api/v1/movies/stats/new`
Counts of new titles since your last session and over recent periods.

**Scope:** `user:read`

```json
{ "sinceSession": 4, "sinceDate": "2026-12-20T09:00:00.000Z", "last24h": 1, "lastWeek": 6, "lastMonth": 20, "lastYear": 180 }
```

### `GET /api/v1/movies/:id`
Full movie detail: metadata, cast, file information and your state. `:id` is a library id, or `tmdb:<id>` / `imdb:tt<id>` for a title that is not in the library (this creates a stub entry that cannot be played; an IMDb id is mapped to TMDB first).

**Scope:** `library:read`

```json
{
  "id": "0f3a…", "title": "The Matrix", "year": 1999, "overview": "…", "runtime": 136,
  "posterUrl": "…", "backdropUrl": "…", "trailerUrl": "…", "source": "library",
  "genres": ["Action"], "cast": [{ "name": "Keanu Reeves", "character": "Neo" }],
  "director": "Lana Wachowski", "imdbRating": 8.7, "rating": 0, "inWatchlist": false,
  "status": "idle", "watchPosition": 0, "watched": false, "durationSeconds": 8170,
  "fileInfo": { "id": "b77c…", "containerFormat": "mp4", "codecVideo": "h264", "codecAudio": "aac", "videoHeight": 1080, "audioTracks": [], "subtitleTracks": [], "versions": [] },
  "cachedVersions": []
}
```

### `GET /api/v1/soundtrack/:movieId`
The movie's soundtrack album tracklist (from MusicBrainz, cached).

**Scope:** `library:read`

```json
{ "movieId": "0f3a…", "found": true, "release": { "mbid": "…", "title": "…", "trackCount": 12, "tracks": [{ "position": 1, "title": "…", "lengthMs": 215000 }], "url": "…" }, "source": "musicbrainz", "fetchedAt": "…" }
```

### `GET /api/v1/recommendations`
Recommendations from your taste profile.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| limit | query | number | Default 24, maximum 100 |

### `GET /api/v1/recommendations/similar/:movieId`
Movies similar to one movie, as a plain array.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| limit | query | number | Default 24, maximum 100 |

```json
[{ "movieId": "5d21…", "title": "Dark City", "year": 1998, "score": 0.81, "explanation": ["…"], "posterUrl": "…", "usedSources": ["…"], "source": "library" }]
```

### `GET /api/v1/recommendations/discover`
Filtered discovery, with optional seed movies or people.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| seedMovieId / seedMovieIds | query | string | One id, or a comma list; `tmdb:<id>` and `imdb:tt<id>` accepted |
| personKeys | query | string | Comma list of person keys. A person with no film in the library seeds from their 3 best-known TMDB films |
| include | query | string | `owned` (default), `notOwned`, `all` |
| genres, keyword, person, language | query | string | Filters |
| yearFrom, yearTo, minRating, minVotes, minRuntime, maxRuntime | query | number | Filters |
| useProfile | query | boolean | Default `true` |
| limit | query | number | Default 24, maximum 100 |

```json
{ "results": [{ "movieId": "5d21…", "title": "Dark City", "score": 0.81 }], "usedSources": ["cold-discover"] }
```

### `GET /api/v1/images/:movieId/:type`
A locally stored movie image.

**Scope:** none (public)

### `GET /api/v1/media/thumbnails/:filename`
A generated thumbnail (JPEG).

**Scope:** none (public)

### `GET /api/v1/media/sprites/:movieId/meta.json`
Layout of the seek-preview sprite sheets. 404 until they are generated.

**Scope:** none (public)

| Param | In | Type | Notes |
|---|---|---|---|
| size | query | string | `small`, `medium`, `large` (default), `xlarge` |

```json
{ "interval": 10, "frameWidth": 320, "frameHeight": 180, "columns": 10, "rows": 10, "sheetCount": 9, "totalFrames": 817, "size": "large", "actualSize": "large", "requestedSize": "large" }
```

### `GET /api/v1/media/sprites/:movieId/:index.jpg`
One sprite sheet, numbered from the values in `meta.json`.

**Scope:** none (public)

| Param | In | Type | Notes |
|---|---|---|---|
| size | query | string | Same values as `meta.json` |

## People

### `GET /api/v1/people/:key`
A person's profile and known-for credits. `:key` is `tmdb:<id>` or `name:<slug>`. Credits that are in the library have `movieId` set.

**Scope:** `library:read`

```json
{
  "person": {
    "id": "c4e0…", "key": "tmdb:6384", "name": "Keanu Reeves", "tmdbId": 6384,
    "profileUrl": "…", "biography": "…", "birthday": "1964-09-02", "knownForDepartment": "Acting",
    "knownForMovies": [{ "tmdbId": 603, "title": "The Matrix", "year": 1999, "character": "Neo", "mediaType": "movie", "movieId": "0f3a…" }],
    "notFound": false
  }
}
```

## Groups / Series

A group of `type` `parent` is a series or collection; a `subgroup` is a season or part.

### `GET /api/v1/groups`
All top-level groups.

**Scope:** `library:read`

```json
{
  "groups": [{ "id": "9a10…", "type": "parent", "groupType": "series", "name": "Band of Brothers", "posterUrl": "…", "overview": "…", "subgroupCount": 1, "totalMembers": 10, "latestMemberAddedAt": "…", "earliestYear": 2001 }]
}
```

### `GET /api/v1/groups/:id`
One group. A parent returns its `children`; a subgroup returns its `movies`.

**Scope:** `library:read`

```json
{ "group": { "id": "9a10…", "type": "parent", "name": "Band of Brothers" }, "children": [{ "id": "1c2b…", "type": "subgroup", "name": "…" }], "movies": [], "altParents": [] }
```

### `GET /api/v1/groups/:id/movies`
All movies in a group, in order. A parent includes every subgroup.

**Scope:** `library:read`

```json
{ "movies": [{ "id": "0f3a…", "title": "…", "runtime": 70, "durationSeconds": 4200, "groupEpisodeOrdinal": 1 }] }
```

## Search

Federated search looks in the local library and in external sources. The query `q` must be at least 2 characters. Each route also has a server-sent events form at `…/stream` that sends results as each source answers. The movie and people streams take `page` (1-based, default 1): page 2 and later return the next 20 TMDB results only, and the final `done` event has `hasMore: true` when TMDB returned a full page.

### `GET /api/v1/search/movies`
Search movies.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| q | query | string | At least 2 characters |

```json
{ "items": [{ "movieId": "0f3a…", "tmdbId": 603, "title": "The Matrix", "year": 1999, "posterUrl": "…", "sources": ["local", "tmdb"], "isOwned": true, "matchScore": 1 }], "sources": ["local", "tmdb"], "errors": [] }
```

### `GET /api/v1/search/people`
Search people.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| q | query | string | At least 2 characters |

```json
{ "items": [{ "personKey": "tmdb:6384", "name": "Keanu Reeves", "knownFor": ["The Matrix"], "sources": ["tmdb"], "isOwned": true, "matchScore": 1 }], "sources": ["tmdb"], "errors": [] }
```

### `GET /api/v1/search/music`
Search artists, albums and tracks. 404 when Music is off.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| q | query | string | At least 2 characters |

```json
{ "items": [{ "kind": "album", "localId": "d0a1…", "mbid": "…", "title": "Discovery", "artist": "Daft Punk", "year": 2001, "sources": ["local", "musicbrainz"], "isOwned": true, "matchScore": 1 }], "sources": ["local", "musicbrainz"], "errors": [] }
```

## Streaming

To play a movie: call `start`, load `streamUrl`, report `progress` while playing, then delete the session.

When you call `start` with an API token (`mu_pat_…` or `mu_app_…`), the response also has `mediaToken`, and `streamUrl` and every subtitle `url` already carry `?token=<mediaToken>`. It is a short-lived (6 hour) token limited to the stream routes of that one movie, so players that cannot send headers (Roku, native HLS) can play the URL as it is. The HLS playlist passes the same `token` on to its segment URLs. Never put your long-lived API token in a URL.

### `GET /api/v1/stream/:movieId/start`
Start a playback session. The server picks direct play when it can, otherwise HLS.

**Scope:** `stream`

| Param | In | Type | Notes |
|---|---|---|---|
| quality | query | string | `480p`, `720p`, `1080p`, `4k`; see `qualities` in the response |
| audioTrack | query | number | Audio track index; default is the movie's default, then the preferred language |
| subtitleTrack | query | number | Subtitle track index for the transcode |
| hevc | query | string | `1` if the player decodes HEVC |
| av1 | query | string | Highest AV1 bit depth the player decodes: `0`, `8`, `10`. Omitted means AV1 plays |
| direct | query | string | `0` forces a transcode (use when direct play showed no video) |

`streamMode` is `direct_play`, `direct_stream` or `transcode`. `format` is `native` (a file with HTTP range support) or `hls`. Resume at `startPosition` (seconds). If `ready` is `false`, poll the status route. A non-null `audioTrackPending` means the requested track is still being prepared.

```json
{
  "sessionId": "6f0c…",
  "movieId": "0f3a…",
  "streamUrl": "/api/v1/stream/6f0c…/manifest.m3u8?token=…",
  "streamMode": "transcode",
  "directPlay": false,
  "ready": false,
  "format": "hls",
  "quality": "1080p",
  "subtitles": [{ "id": "0", "label": "English", "language": "eng", "url": "/api/v1/stream/6f0c…/subtitles/0.vtt?token=…", "default": true }],
  "audioTracks": [{ "index": 0, "language": "eng", "codec": "aac", "channels": 6 }],
  "audioTrack": 0,
  "audioTrackPending": null,
  "qualities": [{ "quality": "1080p", "height": 1080, "label": "1080p (Full HD)" }],
  "startPosition": 1260,
  "durationSeconds": 8170,
  "mediaToken": "…"
}
```

### `GET /api/v1/stream/info/:movieId`
How a movie would be delivered, without starting a session.

**Scope:** `stream`

```json
{ "streamMode": "direct_play", "needsTranscode": false, "hasCache": false, "codecVideo": "h264", "codecAudio": "aac", "videoHeight": 1080 }
```

### `GET /api/v1/stream/:sessionId/status`
Whether an HLS session is ready. `state` can be `preparing`, `running`, `completed` or `failed` (with `error`).

**Scope:** `stream`

```json
{ "state": "running", "ready": true, "progress": 12 }
```

### `GET /api/v1/stream/:sessionId/manifest.m3u8`
The HLS playlist. 503 with `Retry-After` while it is not available yet; 500 if the transcode failed.

**Scope:** `stream`

### `GET /api/v1/stream/:sessionId/:segmentFile`
One HLS segment (`segment_0000.ts`). 503 means not encoded yet: retry. 410 means the cache was bad: start a new session.

**Scope:** `stream`

### `GET /api/v1/stream/direct/:fileId`
The video file for direct play. Supports HTTP range requests.

**Scope:** `stream`

| Param | In | Type | Notes |
|---|---|---|---|
| audio | query | number | Alternate audio track, as given in `streamUrl` |

### `GET /api/v1/stream/download/:movieId`
Download the source file. Supports range requests.

**Scope:** `stream`

### `GET /api/v1/stream/:sessionId/subtitles/:trackIndex.vtt`
One subtitle track as WebVTT.

**Scope:** `stream`

### `GET /api/v1/subtitles/:movieId`
The subtitle tracks of a movie, without a session.

**Scope:** `library:read`

```json
{ "subtitles": [{ "index": 0, "language": "eng", "label": "English", "forced": false, "external": true, "default": true, "fileName": "…" }] }
```

### `POST /api/v1/stream/:sessionId/progress`
Report the playback position. This saves your resume point; send it every few seconds.

**Scope:** `stream`

| Param | In | Type | Notes |
|---|---|---|---|
| positionSeconds | body | number | Current position |

```json
{ "success": true }
```

### `POST /api/v1/stream/:sessionId/seek`
Tell a transcoding session that the player jumped, so encoding restarts there. No effect on direct play.

**Scope:** `stream`

| Param | In | Type | Notes |
|---|---|---|---|
| positionSeconds | body | number | Target position |

### `POST /api/v1/stream/:sessionId/heartbeat`
Keep a session alive while paused.

**Scope:** `stream`

```json
{ "ok": true }
```

### `DELETE /api/v1/stream/:sessionId`
End the session and stop its transcode.

**Scope:** `stream`

```json
{ "success": true }
```

## User data

Ratings are numbers from 0 to 10.

### `GET /api/v1/history`
Your movie watch history, newest first.

**Scope:** `user:read`

| Param | In | Type | Notes |
|---|---|---|---|
| page, pageSize | query | number | Default 1 and 24 |

```json
{ "data": [{ "id": "…", "movieId": "0f3a…", "movieTitle": "The Matrix", "watchedAt": "…", "positionSeconds": 1260, "completed": false }], "total": 1, "page": 1, "pageSize": 24, "totalPages": 1 }
```

### `GET /api/v1/history/positions`
All your resume positions in one call.

**Scope:** `user:read`

```json
{ "positions": [{ "movieId": "0f3a…", "positionSeconds": 1260, "durationSeconds": 8170, "watchedAt": "…" }] }
```

### `DELETE /api/v1/history/movies/:movieId/position`
Forget the resume position (this removes the history entry).

**Scope:** `user:write`

```json
{ "success": true, "cleared": true }
```

### `DELETE /api/v1/history`
Clear your whole movie history.

**Scope:** `user:write`

### `POST /api/v1/movies/:id/watched`
Mark a movie as watched.

**Scope:** `user:write`

```json
{ "success": true }
```

### `DELETE /api/v1/movies/:id/watched`
Mark a movie as unwatched.

**Scope:** `user:write`

### `GET /api/v1/watchlist`
Your watchlist.

**Scope:** `user:read`

```json
[{ "id": "…", "movieId": "0f3a…", "movieTitle": "The Matrix", "movieYear": 1999, "moviePosterUrl": "…", "addedAt": "…", "notes": null, "imdbRating": 8.7, "userRating": null }]
```

### `POST /api/v1/watchlist/:movieId`
Add a movie. 409 if it is already there.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| notes | body | string | Optional |

### `POST /api/v1/watchlist/:movieId/toggle`
Add or remove a movie.

**Scope:** `user:write`

```json
{ "inWatchlist": true }
```

### `DELETE /api/v1/watchlist/:movieId`
Remove a movie.

**Scope:** `user:write`

### `GET /api/v1/bookmarks`
Movies you saved that are not in the library.

**Scope:** `user:read`

```json
{ "bookmarks": [ … ] }
```

### `POST /api/v1/bookmarks`
Save a movie that is not in the library. Send at least one of `tmdbId`, `imdbId`, `title`.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| tmdbId | body | number | Preferred |
| imdbId | body | string | |
| title, year | body | string, number | Fallback |

```json
{ "movieId": "77aa…", "ok": true }
```

### `DELETE /api/v1/bookmarks/:movieId`
Remove a bookmark.

**Scope:** `user:write`

### `GET /api/v1/ratings`
Your movie ratings.

**Scope:** `user:read`

| Param | In | Type | Notes |
|---|---|---|---|
| page, pageSize | query | number | Default 1 and 24 |

```json
{ "data": [{ "id": "…", "movieId": "0f3a…", "rating": 9, "movieTitle": "The Matrix", "updatedAt": "…" }], "total": 1, "page": 1, "pageSize": 24, "totalPages": 1 }
```

### `POST /api/v1/movies/:id/rate`
Rate a movie.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| rating | body | number | 0–10 |

```json
{ "id": "…", "movieId": "0f3a…", "rating": 9, "createdAt": "…", "updatedAt": "…" }
```

### `DELETE /api/v1/movies/:id/rate`
Remove your movie rating.

**Scope:** `user:write`

### `GET /api/v1/entities/:type/:id/rating`
Your rating for any item. `:type` is `movie`, `person`, `artist`, `album` or `track`.

**Scope:** `user:read`

```json
{ "rating": 9 }
```

### `PUT /api/v1/entities/:type/:id/rating`
Set your rating.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| rating | body | number | 0–10 |

### `DELETE /api/v1/entities/:type/:id/rating`
Remove your rating.

**Scope:** `user:write`

### `GET /api/v1/entities/:type/:id/rating-summary`
The server-wide average for an item.

**Scope:** `library:read`

```json
{ "avg": 8.5, "count": 4, "userRating": 9 }
```

### `GET /api/v1/entities/:type/:id/ratings`
Each member's rating, latest first.

**Scope:** `library:read`

```json
[{ "userId": "…", "username": "sam", "displayName": "Sam", "avatarUrl": null, "rating": 9, "ratedAt": "…" }]
```

### `GET /api/v1/favorites`
Your favorites, with a card for each item.

**Scope:** `user:read`

```json
{ "favorites": [{ "id": "…", "entityType": "movie", "entityId": "0f3a…", "key": "…", "role": null, "createdAt": "…", "movie": { "id": "0f3a…", "title": "The Matrix", "posterUrl": "…" } }] }
```

### `GET /api/v1/favorites/keys`
Only the ids, to mark favorites in a list.

**Scope:** `user:read`

```json
{ "personKeys": ["tmdb:6384"], "movieIds": ["0f3a…"], "entityKeys": ["album:d0a1…"] }
```

### `POST /api/v1/favorites`
Add a favorite.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| entityType | body | string | `person`, `movie`, `artist`, `album`, `track` |
| movieId | body | string | For `movie` |
| tmdbId / name | body | number / string | For `person` (one is required) |
| entityId | body | string | For `artist`, `album`, `track` |

```json
{ "favorite": { … }, "ok": true }
```

### `DELETE /api/v1/favorites`
Remove a favorite. Send `entityType` plus `entityId`, `movieId`, `tmdbId` or `name` in the JSON body.

**Scope:** `user:write`

```json
{ "ok": true }
```

### `GET /api/v1/entities/:type/:id/comments`
The comment tree of an item.

**Scope:** `library:read`

```json
{
  "comments": [{ "id": "…", "userId": "…", "authorName": "Sam", "text": "Great scene", "imageUrl": null, "timeSeconds": 1260, "parentId": null, "edited": false, "createdAt": "…", "reactions": [{ "emoji": "👍", "count": 1, "mine": false }], "replies": [] }],
  "count": 1
}
```

### `POST /api/v1/entities/:type/:id/comments`
Add a comment or a reply. Returns the updated `comments` tree.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| text | body | string | Required |
| timeSeconds | body | number or null | Attach to a playback time |
| parentId | body | string or null | Reply to a comment |
| imageUrl | body | string or null | An image from `POST /api/v1/comments/image`. With an image, `text` may be empty |

### `POST /api/v1/comments/image`
Upload an image to attach to a comment. Send one file as `multipart/form-data`. GIF, PNG, JPEG or WebP (the server checks the file bytes), at most 8 MB. Then send the returned `url` as `imageUrl` when you create the comment.

**Scope:** `user:write`

```json
{ "url": "/uploads/comments/2f0c…e1.gif" }
```

### `GET /api/v1/comments/movie/:movieId`
The comment tree of a movie (same shape as above).

**Scope:** `library:read`

### `POST /api/v1/comments/movie/:movieId`
Comment on a movie. Same body as the generic route.

**Scope:** `user:write`

### `PATCH /api/v1/comments/:id`
Edit your comment (`text`, `timeSeconds`).

**Scope:** `user:write`

### `DELETE /api/v1/comments/:id`
Delete your comment (admins can delete any).

**Scope:** `user:write`

### `POST /api/v1/comments/:id/react`
Add or remove an emoji reaction.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| emoji | body | string | The reaction |

### `GET /api/v1/playlists`
Your playlists.

**Scope:** `user:read`

| Param | In | Type | Notes |
|---|---|---|---|
| kind | query | string | `video` (default) or `audio` |
| includeMovies | query | boolean | Add `movies` summaries (video only) |
| sortBy | query | string | `updated` (default), `created`, `name`, `movieCount`, `lastPlayed` |
| sortOrder | query | string | `asc` or `desc` (default) |

```json
[{ "id": "…", "name": "Weekend", "description": null, "kind": "video", "isPublic": false, "publicEdit": false, "itemCount": 4, "updatedAt": "…" }]
```

### `GET /api/v1/playlists/public`
Public playlists of all members.

**Scope:** `user:read`

| Param | In | Type | Notes |
|---|---|---|---|
| kind | query | string | `video` (default) or `audio` |
| includeMovies | query | boolean | Video only |

### `GET /api/v1/playlists/:id`
One playlist with its items: `movies` for video, `tracks` for audio. Private playlists of other users return 404.

**Scope:** `user:read`

```json
{ "id": "…", "name": "Weekend", "kind": "video", "ownerName": "Sam", "movies": [{ "movieId": "0f3a…", "position": 0, "movieTitle": "The Matrix", "moviePosterUrl": "…" }] }
```

### `POST /api/v1/playlists`
Create a playlist.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| name | body | string | Required |
| description | body | string | Optional |
| kind | body | string | `video` (default) or `audio` |
| isPublic, publicEdit | body | boolean | `publicEdit` also makes it public |

### `PATCH /api/v1/playlists/:id`
Change `name`, `description`, `coverUrl`, `isPublic` or `publicEdit`. Owner only.

**Scope:** `user:write`

### `DELETE /api/v1/playlists/:id`
Delete your playlist.

**Scope:** `user:write`

### `POST /api/v1/playlists/:id/items`
Add a movie or track (it must match the playlist kind).

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| itemType | body | string | `movie` or `track` |
| itemId | body | string | Item id |

```json
{ "success": true }
```

### `DELETE /api/v1/playlists/:id/items/:itemType/:itemId`
Remove an item.

**Scope:** `user:write`

### `GET /api/v1/playlists/by-item/:itemType/:itemId`
Your playlists that contain an item.

**Scope:** `user:read`

```json
[{ "id": "…", "name": "Weekend" }]
```

### `GET /api/v1/profile/me`
Your profile, statistics, favorites and recent history.

**Scope:** `user:read`

```json
{ "user": { "id": "…", "username": "sam", "displayName": "Sam", "role": "viewer" }, "stats": { "favoritesCount": 3, "watchedCount": 57, "joinedAt": "…" }, "favorites": [], "history": [], "currentlyWatching": null, "editable": true }
```

### `PATCH /api/v1/profile/me`
Update your profile.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| displayName, username, email | body | string | Optional |
| description | body | string | Up to 500 characters |
| profilePublic | body | boolean | Show your profile to members |
| avatarUrl | body | string or null | Optional |

### `GET /api/v1/notifications`
Your notifications and server announcements, newest first.

**Scope:** `user:read`

| Param | In | Type | Notes |
|---|---|---|---|
| page, pageSize | query | number | Default 1 and 30; `pageSize` maximum 100 |

```json
{ "notifications": [{ "id": "…", "userId": "…", "type": "…", "data": {}, "read": false, "createdAt": "…" }], "hasMore": false }
```

### `GET /api/v1/notifications/unread-count`
Number of unread notifications.

**Scope:** `user:read`

```json
{ "count": 2 }
```

### `POST /api/v1/notifications/:id/read`
Mark one as read.

**Scope:** `user:write`

### `POST /api/v1/notifications/read-all`
Mark all as read.

**Scope:** `user:write`

### `DELETE /api/v1/notifications/:id`
Delete a notification.

**Scope:** `user:write`

### `GET /api/v1/settings/playback`
Your playback preferences.

**Scope:** `library:read`

```json
{ "defaultQuality": "auto", "preferredAudioLanguage": "eng", "autoplay": true, "bufferSize": "normal", "skipTimes": [5, 10, 20], "watchedThresholdSeconds": 30, "completedTailSeconds": 300 }
```

### `PUT /api/v1/settings/playback`
Replace your playback preferences.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| value | body | object | The preferences object |

### `GET /api/v1/settings/rating-display`
Which rating sources you show.

**Scope:** `library:read`

```json
{ "showExternalRatings": true, "providers": { "mu": true, "imdb": true, "tmdb": true, "rt": true, "mc": true } }
```

### `PUT /api/v1/settings/rating-display`
Change which rating sources you show.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| value | body | object | Booleans for `mu`, `imdb`, `tmdb`, `rt`, `mc` |

## Music

Every route in this section returns 404 when the Music feature is off. Check `GET /api/v1/features` first.

### `GET /api/v1/features`
Which product features are on.

**Scope:** none (public)

```json
{ "movies": true, "music": true }
```

### `GET /api/v1/music/home`
Rows for a music home screen. `recentlyAdded`, `continueListening` and `favorites` are albums; `mostPlayed` is tracks.

**Scope:** `library:read`

```json
{ "recentlyAdded": [{ "id": "d0a1…", "title": "Discovery", "artistCredit": "Daft Punk", "artUrl": "/api/v1/music/art/…?size=600" }], "continueListening": [], "mostPlayed": [], "favorites": [] }
```

### `GET /api/v1/music/albums`
List albums.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| page, pageSize | query | number | Default 60, maximum 200 |
| q | query | string | Search text |
| genre | query | string | Genre name |
| artistId | query | string | Albums of one artist |
| yearFrom, yearTo, minRating | query | number | Filters |
| sort | query | string | `added` (default), `title`, `artist`, `year`, `rating` |
| order | query | string | `asc` or `desc` |

```json
{
  "items": [{ "id": "d0a1…", "title": "Discovery", "artistCredit": "Daft Punk", "artists": [{ "id": "…", "name": "Daft Punk" }], "year": 2001, "artUrl": "/api/v1/music/art/…?size=600", "trackCount": 14, "totalSeconds": 3660, "ratingAvg": null, "addedAt": "…" }],
  "total": 1, "page": 1, "pageSize": 60
}
```

### `GET /api/v1/music/albums/:id`
Album detail with its tracks.

**Scope:** `library:read`

```json
{ "id": "d0a1…", "title": "Discovery", "genres": ["Electronic"], "label": null, "isCompilation": false, "tracks": [{ "id": "t1…", "title": "One More Time", "discNo": 1, "trackNo": 1, "durationSeconds": 320 }], "userRating": null }
```

### `GET /api/v1/music/albums/:id/track-ids`
Track ids of an album in play order.

**Scope:** `library:read`

```json
["t1…"]
```

### `GET /api/v1/music/artists`
List album artists.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| page, pageSize | query | number | Default 60, maximum 200 |
| q, genre | query | string | Filters |
| sort | query | string | `name` (default), `added`, `albums` |
| order | query | string | `desc` reverses name order |

```json
{ "items": [{ "id": "…", "name": "Daft Punk", "imageUrl": null, "albumCount": 4 }], "total": 1, "page": 1, "pageSize": 60 }
```

### `GET /api/v1/music/artists/:id`
Artist detail: biography, albums and popular tracks.

**Scope:** `library:read`

```json
{ "id": "…", "name": "Daft Punk", "bio": "…", "genres": ["Electronic"], "albums": [], "appearsOn": [], "popularTracks": [], "userRating": null }
```

### `GET /api/v1/music/tracks`
List tracks.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| page, pageSize | query | number | Default 60, maximum 200 |
| q | query | string | Search text |
| artistId | query | string | Tracks of one artist |
| minRating | query | number | Minimum average rating |
| sort | query | string | `title` (default), `artist`, `album`, `duration`, `added`, `plays`, `rating` |
| order | query | string | `asc` or `desc` |

```json
{ "items": [{ "id": "t1…", "title": "One More Time", "albumId": "d0a1…", "albumTitle": "Discovery", "artistCredit": "Daft Punk", "durationSeconds": 320, "artUrl": "/api/v1/music/art/…?size=256", "playCount": 3 }], "total": 1, "page": 1, "pageSize": 60 }
```

### `GET /api/v1/music/tracks/:id`
Track detail with its files, lyrics and credits.

**Scope:** `library:read`

```json
{ "id": "t1…", "title": "One More Time", "files": [{ "id": "f1…", "codec": "flac", "sampleRate": 44100, "bitDepth": 16, "lossless": true }], "lyrics": null, "appearsOn": [], "credits": [] }
```

### `GET /api/v1/music/genres`
Genres with album counts.

**Scope:** `library:read`

```json
[{ "name": "Electronic", "albumCount": 12 }]
```

### `GET /api/v1/music/search`
Quick local search (up to 8 of each kind).

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| q | query | string | Search text |

```json
{ "artists": [], "albums": [], "tracks": [{ "id": "t1…", "title": "One More Time" }] }
```

### `GET /api/v1/music/art/:artId`
Album or artist art (JPEG). Use the `artUrl` / `imageUrl` values the API returns.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| size | query | number | Default 600 |

### `GET /api/v1/music/stream/:trackId/start`
Start playing a track. Audio is progressive HTTP, not HLS.

**Scope:** `stream`

| Param | In | Type | Notes |
|---|---|---|---|
| profile | query | string | `original`, `lossless`, `max`, `high`, `normal`, `low`; default is the server setting |
| caps | query | string | Comma list of codecs the player decodes; letters and digits only |

```json
{
  "sessionId": "t1….9f2c01ab",
  "ref": { "type": "track", "id": "t1…" },
  "trackFileId": "f1…",
  "streamUrl": "/api/v1/music/files/f1…?p=original&c=flac%2Cmp3",
  "profile": "original",
  "original": true,
  "codec": "flac",
  "durationSeconds": 320,
  "startPosition": 0,
  "replayGainTrack": null,
  "replayGainAlbum": null,
  "waveformUrl": "/api/v1/music/waveform/f1…",
  "sampleRate": 44100,
  "bitDepth": 16,
  "bitrateKbps": 900
}
```

### `GET /api/v1/music/files/:trackFileId`
The audio bytes (original or transcoded). Supports range requests. The first request for a transcode can take a moment.

**Scope:** `stream`

| Param | In | Type | Notes |
|---|---|---|---|
| p | query | string | Profile, as given in `streamUrl` |
| c | query | string | Codec list, as given in `streamUrl` |

### `POST /api/v1/music/stream/:sessionId/progress`
Report listening progress. Send `completed: true` at the end to count a play.

**Scope:** `stream`

| Param | In | Type | Notes |
|---|---|---|---|
| positionSeconds | body | number | Current position |
| completed | body | boolean | Track finished |

```json
{ "ok": true }
```

### `GET /api/v1/music/waveform/:trackFileId`
Peaks (0 to 1) for a waveform seek bar.

**Scope:** `stream`

```json
{ "trackFileId": "f1…", "samplesPerSecond": 4, "peaks": [0.12, 0.4] }
```

### `GET /api/v1/music/tracks/:id/lyrics`
Lyrics, or `null` when there are none.

**Scope:** `library:read`

```json
{ "plain": "…", "syncedLrc": "[00:12.00]…", "source": "…" }
```

### `POST /api/v1/music/discover`
Suggest artists, albums and tracks from seed items.

**Scope:** `user:write`

| Param | In | Type | Notes |
|---|---|---|---|
| seeds | body | array | `{ type, id }`; `type` is `artist`, `album`, `track`; `id` is a local id or `mb:<mbid>` |
| filters | body | object | `genre`, `yearFrom`, `yearTo`, `inLibraryOnly` |
| limit | body | number | Per group, default 24, maximum 60 |

```json
{ "artists": [], "albums": [{ "kind": "album", "localId": "d0a1…", "title": "Homework", "inLibrary": true, "score": 0.7, "reasons": ["…"], "strategies": ["local-content"] }], "tracks": [], "strategies": [{ "name": "local-content", "ok": true, "count": 1 }] }
```

## Uploads & editing

Uploads send one file per `multipart/form-data` request. Put the text fields before the file field. Then call `finalize`.

### `GET /api/v1/library/upload/targets`
Movie folders you can upload into.

**Scope:** `media:write`

```json
{ "targets": [{ "id": "s1…", "path": "/media/movies", "label": null, "isDefault": true }] }
```

### `GET /api/v1/library/stats`
A breakdown of the movie library. The server caches it and builds it again when the library changes.

Counts are of *titles*: a TV series or collection counts once, and movies with the same TMDB id count once. Genres are normalized. "Lead cast" is the top 5 billed. Each row carries the value to use with the `GET /movies` filters (`key` or `filter`), and people carry a `/people/:key` key.

**Scope:** `library:read`

```json
{
  "generatedAt": "2026-12-31T19:00:00.000Z",
  "totals": { "movies": 3272, "titles": 2463, "series": 54, "collections": 20, "withMetadata": 2882,
    "runtimeMinutes": 301129, "fileBytes": 5796231525532, "fileSeconds": 18441438, "files": 3298, "people": 56878 },
  "years": [{ "year": 1999, "count": 41 }],
  "decades": [{ "decade": 1990, "count": 444 }],
  "genres": [{ "key": "drama", "label": "Drama", "count": 1303 }],
  "cast": { "top5": [{ "personKey": "tmdb:380", "filter": "380", "name": "Robert De Niro", "count": 38, "profileUrl": "…" }], "top10": [], "all": [] },
  "directors": [{ "personKey": "name:steven-spielberg", "filter": "Steven Spielberg", "name": "Steven Spielberg", "count": 24 }],
  "writers": [], "studios": [], "keywords": [],
  "languages": [{ "key": "en", "label": "English", "count": 1880 }],
  "countries": [{ "key": "US", "label": "United States", "count": 1473 }],
  "contentRatings": [{ "key": "r", "label": "R", "count": 900 }],
  "runtimes": [{ "label": "90–119 min", "min": 90, "max": 119, "count": 1324 }],
  "ratings": { "imdb": [{ "label": "7–8", "min": 7, "max": 8, "count": 963 }], "tmdb": [], "mu": [] },
  "addedByMonth": [{ "key": "2026-09", "label": "2026-09", "count": 250 }],
  "files": { "resolutions": [{ "key": "1080p", "label": "1080p", "count": 2148 }], "videoCodecs": [], "audioCodecs": [], "hdr": [] },
  "mostWatched": [{ "movieId": "3812…", "title": "The King", "year": 2019, "posterUrl": "…", "plays": 3, "viewers": 3 }],
  "coverage": { "metadata": 2882, "cast": 2863 }
}
```

A row with an empty `key` is the "Unknown" group (no value). Rating ranges are `min` inclusive, `max` exclusive (like `maxRating`); runtime ranges are inclusive on both ends.

### `GET /api/v1/library/upload/pending`
Uploaded video files that the scan has not imported yet. Only your own uploads are listed (admins see every uploader's). Each one leaves this list when `upload:imported` is sent for it, or after 2 hours if its upload was never finalized.

**Scope:** `media:write`

```json
{ "files": [{ "uploadId": "u1…", "relativePath": "Heat (1995)/Heat.mkv" }] }
```

### `POST /api/v1/library/upload/preflight`
Find names that already exist in the folder.

**Scope:** `media:write`

| Param | In | Type | Notes |
|---|---|---|---|
| sourceId | body | string | Target folder |
| names | body | string[] | File or folder names |

```json
{ "conflicts": [] }
```

### `POST /api/v1/library/upload/detect`
Check which video files will be indexed, with their likely match.

**Scope:** `media:write`

| Param | In | Type | Notes |
|---|---|---|---|
| sourceId | body | string | Target folder |
| files | body | array | `{ relativePath, size }`, up to 500 |

Each result row has `relativePath`, `title`, `year`, `episode`, `willIndex`, and when known `reason` (`extra` or `size`), `tmdbId`, `matchedTitle`, `posterUrl`.

### `POST /api/v1/library/upload`
Upload one movie file (up to 50 GB).

**Scope:** `media:write`

| Param | In | Type | Notes |
|---|---|---|---|
| sourceId | body (multipart) | string | Required |
| relativePath | body (multipart) | string | Path inside the folder |
| uploadId | body (multipart) | string | Your id for the batch |
| fileTotal | body (multipart) | number | Optional |
| file | body (multipart) | file | Must be last |

```json
{ "ok": true, "bytes": 734003200, "relativePath": "Heat (1995)/Heat.mkv" }
```

### `POST /api/v1/library/upload/finalize`
Finish a batch and start a scan.

**Scope:** `media:write`

| Param | In | Type | Notes |
|---|---|---|---|
| sourceId, uploadId, rootName | body | string | `rootName` is the top file or folder name |

```json
{ "ok": true }
```

### `GET /api/v1/music/upload/targets`
Music folders you can upload into.

**Scope:** `media:write`

### `POST /api/v1/music/upload/preflight`
Find names that already exist. Body: `sourceId`, `names`.

**Scope:** `media:write`

```json
{ "conflicts": [] }
```

### `POST /api/v1/music/upload`
Upload one audio file or `.zip` (up to 20 GB). Same multipart fields as the movie upload.

**Scope:** `media:write`

```json
{ "ok": true, "written": ["Daft Punk/Discovery/01 One More Time.flac"], "skipped": [], "bytes": 31457280 }
```

### `POST /api/v1/music/upload/finalize`
Import the uploaded files. Body: `sourceId`, `uploadId`, `rootName`.

**Scope:** `media:write`

```json
{ "ok": true, "files": 14 }
```

### `GET /api/v1/metadata/search`
Search metadata providers for a match.

**Scope:** `library:read`

| Param | In | Type | Notes |
|---|---|---|---|
| q | query | string | Title |
| type | query | string | Optional |

```json
{ "candidates": [ … ] }
```

### `POST /api/v1/movies/:id/assign-metadata`
Apply a chosen match to a movie.

**Scope:** `media:write`

| Param | In | Type | Notes |
|---|---|---|---|
| tmdbId | body | number | One of the two |
| imdbId | body | string | One of the two |

### `PATCH /api/v1/movies/:id`
Edit movie fields. Admin only.

**Scope:** `admin`

| Param | In | Type | Notes |
|---|---|---|---|
| title, overview, tagline, releaseDate, language, country, contentRating | body | string | All optional |
| year, runtimeMinutes, tmdbId | body | number | |
| imdbId, posterUrl, backdropUrl, trailerUrl | body | string | |
| hidden | body | boolean | |

### `PUT /api/v1/subtitles/:movieId/:trackIndex/default`
Set the movie's default subtitle.

**Scope:** `media:write`

```json
{ "success": true }
```

### `POST /api/v1/subtitles/:movieId/upload`
Upload a subtitle file (multipart, one file).

**Scope:** `media:write`

```json
{ "subtitle": { "index": 2, "language": "en", "label": "…", "external": true, "fileName": "…" } }
```

### `PUT /api/v1/music/tracks/:id/lyrics`
Save lyrics for a track.

**Scope:** `media:write`

| Param | In | Type | Notes |
|---|---|---|---|
| plain | body | string or null | Plain text |
| syncedLrc | body | string or null | LRC format |

```json
{ "ok": true }
```

### `POST /api/v1/music/albums/:id/match`
Match an album to a MusicBrainz release.

**Scope:** `media:write`

| Param | In | Type | Notes |
|---|---|---|---|
| releaseMbid | body | string | Exact release (UUID) |
| releaseGroupMbid | body | string | Or a release group (UUID) |

## Admin

These need an admin user and, for tokens, the `admin` scope (personal tokens only).

### `GET /api/v1/users`
List user accounts.

**Scope:** `admin`

### `POST /api/v1/users`
Create a user. Body: `username`, `password`, `email`, `role`.

**Scope:** `admin`

### `GET /api/v1/sources`
List media folders. Query `kind` is `video` or `audio`.

**Scope:** `admin`

### `POST /api/v1/sources/scan`
Scan all enabled media folders.

**Scope:** `admin`

```json
{ "message": "Scan complete", "sourceCount": 2, "filesFound": 420, "filesAdded": 3, "filesUpdated": 0, "filesRemoved": 0, "reEncodeJobsQueued": 0 }
```

### `GET /api/v1/admin/server/stats`
Server statistics.

**Scope:** `admin`

### `GET /api/v1/stream/sessions`
Active playback sessions.

**Scope:** `admin`

### `GET /api/v1/admin/apps`
List registered third-party apps.

**Scope:** `admin`

### `POST /api/v1/admin/apps`
Register an app. The response includes its public `clientId`.

**Scope:** `admin`

| Param | In | Type | Notes |
|---|---|---|---|
| name | body | string | Required |
| description, homepageUrl, iconUrl | body | string | Optional |
| allowedScopes | body | string[] | Scopes the app may ask for |
| official, enabled | body | boolean | Optional |

```json
{ "id": "3b0d…", "clientId": "…", "name": "TV app", "allowedScopes": ["library:read", "stream"], "official": false, "enabled": true }
```

### `PUT /api/v1/admin/apps/:id`
Update an app (same body as register).

**Scope:** `admin`

### `DELETE /api/v1/admin/apps/:id`
Delete an app.

**Scope:** `admin`

### `GET /api/v1/admin/tokens`
List API tokens of all users.

**Scope:** `admin`

### `DELETE /api/v1/admin/tokens/:id`
Revoke any token.

**Scope:** `admin`

### `GET /api/v1/admin/developer/policy`
The developer access policy. `maxTokenDays` 0 means no limit.

**Scope:** `admin`

```json
{ "allowPersonalTokens": true, "allowApps": true, "maxTokenDays": 0 }
```

### `PUT /api/v1/admin/developer/policy`
Change the policy.

**Scope:** `admin`

| Param | In | Type | Notes |
|---|---|---|---|
| allowPersonalTokens | body | boolean | Allow personal tokens |
| allowApps | body | boolean | Allow app pairing |
| maxTokenDays | body | number | Maximum token lifetime |
