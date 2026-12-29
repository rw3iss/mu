# Developer Guide

Build your own app, script or TV channel on top of this Mu server. This guide explains how to sign in, which permissions to ask for, and how to browse and play media. The exact endpoints are in the [API Reference](/help/api).

## Overview

- **Base URL:** `<your server>/api/v1`, for example `https://mu.example.net/api/v1`. All requests and responses are JSON unless an endpoint says otherwise.
- **Credential:** send `Authorization: Bearer <token>` on every request that is not public.
- **Rights:** a credential always acts **as a member**. It can never do more than that member's role (viewer, contributor or admin) allows. An API token can also be limited further with **scopes**.
- **Check your credential:** `GET /api/v1/auth/whoami` returns the member, the kind of credential, and its scopes.

## Choosing how to sign in

| Method | Use it for | Token | Rights |
|---|---|---|---|
| **Personal access token** | Your own scripts and apps | `mu_pat_…`, made in **Settings → Developer** | Your role, limited to the scopes you pick |
| **Registered app + pairing** | An app that many members install (for example a Roku channel) | `mu_app_…`, from device pairing | The member's role ∩ the app's allowed scopes ∩ what the member approved |
| **Password login** (fallback) | Quick tests, or a client that cannot use tokens yet | A login token (JWT) from `POST /api/v1/auth/login`, valid 7 days | The member's full role |

Use a token when you can. A token does not need the member's password, the member can see and revoke it, and it can be limited to what your app needs.

**Password login** still works, as before. The app must keep the password and sign in again when it gets a 401. Login is limited to 10 attempts per minute per IP address.

## Scopes

| Scope | Allows | Lowest role |
|---|---|---|
| `library:read` | List, search and read movies, music, people, groups and artwork | viewer |
| `stream` | Start playback, stream movies, music and subtitles, report progress | viewer |
| `user:read` | Your history, watchlist, favorites, ratings, playlists, profile and notifications | viewer |
| `user:write` | Rate, comment, edit playlists, watchlist, favorites, profile and settings | viewer |
| `media:write` | Edit metadata, upload and delete movies and music | contributor |
| `admin` | Admin endpoints. **Personal tokens only**; apps can never get it | admin |

Presets in the token dialog: **Watch** (`library:read stream user:read`), **Watch & interact** (+ `user:write`), **Manage media** (+ `media:write`) and **Full**.

A request outside the token's scopes returns **403** with `{ "error": "insufficient_scope", "required": "<scope>" }`. When the member's role is lowered, or the member is disabled, the token loses those rights within a minute.

## Personal access tokens

1. Sign in to Mu in a browser and open **Settings → Developer**.
2. Click **New token**. Give it a name (for example "Living-room Roku"), pick a preset or scopes, and pick an expiry.
3. Copy the token **now**. Mu shows it only once and stores only a hash of it.
4. Send it as `Authorization: Bearer mu_pat_…`.

You can revoke a token at any time in the same place. Tokens cannot make other tokens: making or revoking tokens needs a signed-in browser session.

**Tip:** for an app that only plays media, make a separate **viewer** account (an admin adds it in **Settings → Users**), and give its token the **Watch** preset.

## Registered apps and device pairing

For an app that many members use, an admin registers it once in **Settings → Developer → Apps**. The admin sets the name, the description and the scopes the app may ask for. Mu then gives the app a public **client id** (`mu_client_…`). The client id is not a secret, so it can ship inside the app.

Each member then connects the app to their own account by pairing, which works well on a TV:

1. The app calls `POST /api/v1/apps/device/code` with `{ "clientId": "mu_client_…", "deviceName": "Bedroom Roku" }`. Optionally, it adds `"scopes": [...]` to ask for fewer scopes than the app is allowed.
2. The app shows the `userCode` (for example `K7QF-2M9D`) and the `verificationUri` (`<server>/link`). It can also show a QR code of `verificationUriComplete`.
3. The member opens `/link` on a phone or computer, signs in, checks the app and its permissions, and clicks **Approve**.
4. Meanwhile, the app calls `POST /api/v1/apps/device/token` with `{ "deviceCode": "…" }` every `interval` seconds (5):
   - `400 { "error": "authorization_pending" }`: keep waiting.
   - `400 { "error": "slow_down" }`: poll less often.
   - `400 { "error": "access_denied" }` or `"expired_token"`: stop, and show a new code if the user wants to try again. A code lasts 10 minutes.
   - `200 { "accessToken": "mu_app_…", "scopes": [...], "user": {...} }`: store the token securely and use it.

Members see connected apps in **Settings → Developer** and can disconnect them there. An admin can disable an app (all its tokens stop working) or revoke single tokens.

## Browsing the library

- `GET /api/v1/movies?page=1&pageSize=50&sortBy=addedAt&sortOrder=desc` returns pages of movies with ratings, a poster, and your watch position.
- `GET /api/v1/movies/:id` returns the full detail (cast, genres, files, your rating).
- `GET /api/v1/movies/continue-watching`, `GET /api/v1/movies/recent` and `GET /api/v1/history` are good for home rows.
- Music (when the server has it turned on): `GET /api/v1/music/home`, `/music/albums`, `/music/artists`, `/music/tracks`.

**Images:** `posterUrl`, `backdropUrl` and similar fields are either full `https://` URLs or server paths that start with `/`. Put the server origin in front of a path, and send the same `Authorization` header when you fetch it.

## Playing a movie

1. `GET /api/v1/stream/:movieId/start` starts a playback session. The response has `sessionId`, `streamUrl`, `format` (`native` = direct file, `hls` = HLS playlist), `ready`, `subtitles[]`, `audioTracks[]`, `startPosition` (the resume point) and `durationSeconds`.
2. If `ready` is `false`, the server is still transcoding. Poll `GET /api/v1/stream/:sessionId/status` until it is ready, or let your HLS player retry. While the playlist is not ready, it returns `503` with `Retry-After: 1`.
3. Play `<server><streamUrl>`.
4. Every 10–15 seconds, send `POST /api/v1/stream/:sessionId/progress` with `{ "positionSeconds": 123 }`. This saves the resume point and the history.
5. When playback stops, send `DELETE /api/v1/stream/:sessionId`.

**URLs for players that cannot send headers.** When you start a stream with an **API token**, the response also has `mediaToken`. Every URL in the response (`streamUrl` and each subtitle `url`) already includes `?token=<mediaToken>`. A media token:

- lasts 6 hours;
- works only for that one movie's stream routes;
- stops working when the API token is revoked.

The HLS playlist carries the same `token` on to its segment URLs, so a native HLS player works without headers. **Never put your `mu_pat_`/`mu_app_` token in a URL**: Mu rejects it there (401), because URLs end up in logs.

With a password-login token, add `?token=<login token>` to the stream URL yourself.

## Playing music

`GET /api/v1/music/stream/:trackId/start` returns a `streamUrl` (`/api/v1/music/files/…`) that plays as a normal progressive file. Send the `Authorization` header when you fetch it. Report progress with `POST /api/v1/music/stream/:sessionId/progress`.

## Platform notes: Roku

- Use `roUrlTransfer` for API calls. Call `AddHeader("Authorization", "Bearer " + token)` and `SetCertificatesFile("common:/certs/ca-bundle.crt")` for HTTPS.
- For **Poster**, **Video** and **Audio** nodes, give the node an `roHttpAgent` with the same header: `agent = CreateObject("roHttpAgent")`, `agent.AddHeader("Authorization", "Bearer " + token)`, `node.setHttpAgent(agent)`. For movies you can also play the tokenized `streamUrl` from the start response as it is.
- Movies: set the content node's `streamFormat` to `"hls"` when `format` is `"hls"`, else `"mp4"`. Subtitles are WebVTT (`subtitleTracks` / `SubtitleConfig`).
- Store the `mu_app_`/`mu_pat_` token in the registry (`roRegistrySection`), never in source code.

## Errors and limits

| Status | Meaning |
|---|---|
| 400 | Bad input (the message says what), or a device-pairing state (`authorization_pending`, …) |
| 401 | No credential, or an invalid, expired or revoked token. For a password login, sign in again |
| 403 | Your role does not allow it, or `insufficient_scope` |
| 404 | Not found, or the feature (for example music) is turned off |
| 429 | Rate limited (login, registration, pairing). Wait `retryAfter` seconds |

## Reading these docs from the API

These pages are also available to apps and agents:

- `GET /api/v1/help` lists the pages.
- `GET /api/v1/help/developers?format=md` returns this guide as Markdown.
- `GET /api/v1/help/api?format=md` returns the API reference.
- `?format=html` returns rendered HTML, and the default is JSON `{ slug, title, summary, markdown }`.
