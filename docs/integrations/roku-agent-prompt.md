# Prompt for the Roku app's coding agent

Copy everything below the line into the agent that works on the Roku channel.
Replace `<MU_SERVER_URL>` (for example `https://mu.ryanweiss.net`) and, once the Mu
admin has registered the app, `<MU_CLIENT_ID>`.

---

You are updating a Roku channel (BrightScript + SceneGraph) that browses and plays
media from a self-hosted **Mu** server at `<MU_SERVER_URL>`. The app currently signs in
with a member's username and password (`POST /api/v1/auth/login`) and uses the
returned 7-day login token. Mu now has **scoped API tokens** and **device pairing** for
third-party apps. Move the app to them. Keep password login only as a hidden fallback.

## 1. Read the official docs first (they are the source of truth)

Fetch these with any valid credential (Bearer header). They are Markdown:

- `GET <MU_SERVER_URL>/api/v1/help/developers?format=md`: the developer guide (sign-in methods, scopes, pairing, playback, Roku notes, errors).
- `GET <MU_SERVER_URL>/api/v1/help/api?format=md`: the API reference. Each endpoint has its method, path, required scope, parameters and an example response.
- `GET <MU_SERVER_URL>/api/v1/help`: the list of help pages.

A person can read the same pages at `<MU_SERVER_URL>/help/developers` and `/help/api`. If something below conflicts with those docs, the docs win.

## 2. Authentication: what to build

### Primary: device pairing (no password on the TV)

The Mu admin registers the app once (Settings → Developer → Registered Apps) and gives
you its public client id, `<MU_CLIENT_ID>` (`mu_client_…`, not a secret, safe to ship).

1. On first launch, or when there is no stored token: `POST /api/v1/apps/device/code`
   with the body `{ "clientId": "<MU_CLIENT_ID>", "deviceName": "<Roku model/room>" }`.
   You can add `"scopes": ["library:read","stream","user:read","user:write"]` to ask
   for less than the app is allowed.
2. Show the user: "Go to **<verificationUri>** and enter **<userCode>**". Also show a QR
   code of `verificationUriComplete` if you can. The code expires in `expiresIn` seconds (600).
3. Poll `POST /api/v1/apps/device/token` with `{ "deviceCode": "…" }` every `interval` seconds (5):
   - `400 authorization_pending`: keep polling.
   - `400 slow_down`: add 5 seconds to the interval.
   - `400 access_denied` / `expired_token`: stop, and offer "Get a new code".
   - `200`: you get `{ accessToken: "mu_app_…", scopes, user }`. Store `accessToken` in
     `roRegistrySection("mu")`, and show "Signed in as <user.displayName or username>".
4. On every API call send `Authorization: Bearer <accessToken>`.
5. On `401` from any call, the token was revoked or the member was disabled. Delete the
   stored token and start pairing again.
6. Add "Sign out" to settings. It deletes the token locally. The member can also revoke the
   app on the server (Settings → Developer → Connected Apps).

### Until the app is registered: personal access token

The member makes a token in Mu (Settings → Developer → New token, preset **Watch** or
**Watch & interact**) and types or pastes it into the app once. It looks like `mu_pat_…`.
Use it exactly like the app token. This is also good for development.

### Fallback: password login (keep, but hide behind "Advanced")

`POST /api/v1/auth/login {username,password}` returns `accessToken` (a JWT, full role
rights, 7 days). Log in again on 401. Login is rate-limited (10/min/IP → `429`, see
`retryAfter`). Do **not** store the password if the member uses pairing or a token.

### Checking the credential

`GET /api/v1/auth/whoami` returns `{ user, auth: "password"|"token"|"app", scopes, token, app }`.
Call it at startup to validate the stored token. Use `scopes` to hide features the
token can't use, for example rating and watchlist need `user:write`.

## 3. Accounts and users

- With **pairing**, each member signs in to their own Mu account. You don't need to create any user.
- For a shared living-room TV, the Mu admin can create a **viewer** account (Settings → Users),
  for example `livingroom`. Pair the TV with that account, or make a personal token for it.
- A viewer can't upload or edit media. The app needs no more than
  `library:read`, `stream`, `user:read`, `user:write`.

## 4. API calls to change or adopt

All paths are under `<MU_SERVER_URL>/api/v1`. Check names, parameters and fields in the API reference.

| Screen | Call |
|---|---|
| Home rows | `GET /movies/continue-watching`, `GET /movies/recent`, `GET /movies/trending`, `GET /history` |
| Library grid | `GET /movies?page=&pageSize=&sortBy=&sortOrder=&genre=` (returns `movies`, `total`, `totalPages`) |
| Genres | `GET /movies/genres` |
| Search | `GET /movies/search?q=` (or the federated search routes in the reference) |
| Movie detail | `GET /movies/:id` |
| Watchlist | `GET /watchlist`; toggle with the watchlist routes (`user:write`) |
| Rating | `PUT /entities/movie/:id/rating {rating}` (`user:write`); Mu average is `muRating`/`muRatingCount` on movie rows |
| Music (if enabled; 404 means it is off) | `GET /music/home`, `/music/albums`, `/music/artists`, `/music/tracks`, `GET /music/stream/:trackId/start` |

**Images:** `posterUrl`/`backdropUrl` are full URLs, or server paths starting with `/`.
Put `<MU_SERVER_URL>` in front of a path.

## 5. Playback (important changes)

1. `GET /stream/:movieId/start` (optionally `?subtitleTrack=&audioTrack=`). Use
   `startPosition` to offer "Resume from mm:ss".
2. With an API token (`mu_pat_` / `mu_app_`), the response includes `mediaToken`.
   **`streamUrl` and each `subtitles[].url` already have `?token=<mediaToken>`.** Play
   `<MU_SERVER_URL> + streamUrl` exactly as given. The media token lasts 6 hours, works only for
   that movie, and the HLS playlist carries it on to every segment. You don't need headers
   on the Video node.
3. `format: "hls"` → content node `streamFormat = "hls"`; `format: "native"` → `"mp4"`.
4. If `ready` is `false` (live transcode), wait and poll `GET /stream/:sessionId/status`.
   The playlist returns `503` with `Retry-After: 1` until the first segment exists.
5. Subtitles are WebVTT. Add them as `subtitleTracks` with the tokenized URLs.
6. Every 10–15 s while playing: `POST /stream/:sessionId/progress {"positionSeconds": n}`
   (saves the resume point and the history). On stop: `DELETE /stream/:sessionId`.
7. **Never put `mu_pat_`/`mu_app_` tokens in a URL**: Mu answers 401. Use the
   Authorization header for API calls (`roUrlTransfer.AddHeader`). For media, use the
   tokenized URLs. For music files, posters and anything else fetched by a node, give the
   node an `roHttpAgent` with the header:
   `agent = CreateObject("roHttpAgent") : agent.AddHeader("Authorization", "Bearer " + token) : node.setHttpAgent(agent)`.
8. With the password-login fallback there is no `mediaToken`. Add `?token=<login token>`
   to `streamUrl` yourself.

## 6. Errors to handle

| Status | Action |
|---|---|
| 401 | Credential invalid or revoked → clear it, re-pair (or log in again for the fallback) |
| 403 `{"error":"insufficient_scope","required":"…"}` | The token lacks a scope → hide the feature, or tell the user to pair again with more permissions |
| 403 (other) | The member's role doesn't allow it |
| 404 | Not found, or the feature (for example music) is turned off on this server |
| 429 | Rate limited → wait `retryAfter` seconds |

## 7. Done when

- A fresh install pairs with a code and never asks for a password.
- Browse, search, detail and play (direct and HLS, with subtitles and resume) all work with the app token.
- Progress is reported, and "Continue watching" in the Mu web app shows the Roku sessions.
- Revoking the app in Mu → the next call gets 401, and the app returns to the pairing screen.
- No token appears in any URL except the server-provided media URLs.
