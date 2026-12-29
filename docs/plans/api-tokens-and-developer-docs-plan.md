# API Tokens, Third-Party Apps and Developer Docs — Plan

> **STATUS 2026-12-29 — DONE.** All four phases implemented (tokens + scopes, media URLs, apps + pairing, help pages). Deviations: signed media URLs are short-lived JWTs (`type:'media'`, reusing the share-link movie-scope check) passed as `?token=` rather than a separate HMAC `?st=` param; help docs are Markdown files in `docs/help/` with a route-drift test instead of a typed registry in `@mu/shared`; music files have no media token (clients send the header — Roku `roHttpAgent`).

## 1. Where Mu is today

| Topic | Today |
|---|---|
| Auth for API clients | `POST /api/v1/auth/login {username,password}` → `{ user, accessToken }`. The token is a JWT (`auth.jwtExpiresIn`, default **7d**), sent as `Authorization: Bearer`, the `mu_access_token` cookie, or `?token=` (stream URLs). |
| Refresh | None. A client must keep the password and log in again after a 401. |
| Permissions | Role → action table (`@mu/shared` `ROLE_ACTIONS`): `admin` / `contributor` / `viewer` (+ synthetic `share`). Routes declare `@RequireAction(action)`. |
| API keys | **Not implemented.** A `api_keys` table exists in the schema (`user_id, name, key_hash, last_used_at, expires_at`) but no code uses it. |
| Login rate limit | None. |
| API docs | None for third parties. |

**Is the Roku friend's approach OK?** Yes, it works and it is allowed: it is a
normal user session, with that user's full permissions. Weak points:

1. The app must store the user's **password** (to log in again every 7 days).
2. The token has the user's **full** rights — a bug or leak in the app can do
   anything the user can (delete playlists, comment, upload when contributor).
3. The user cannot see or revoke what the app holds, except by changing the
   password (which kills every session).
4. Long-lived JWTs in `?token=` stream URLs can end up in logs.

## 2. Target model

Two kinds of credential, one mechanism (**scoped tokens bound to a user**):

| | Personal access token (PAT) | App token |
|---|---|---|
| Made by | The user, in Settings → Developer | The **pairing flow** of a registered app (user approves on a web page) |
| For | Scripts, a member's own app (e.g. the Roku app today) | Official / shared apps that many users install (Roku channel, TV app) |
| Scopes | User picks; capped by role | App's allowed scopes ∩ what the user approves; capped by role |
| Shown in | Settings → Developer → Tokens | Settings → Developer → Connected apps |
| Revoked by | User, admin | User (per app), admin (per token or the whole app) |

Rules for both:

- **Effective rights = role actions ∩ token scopes**, computed on every request
  from the user's *current* role. A downgrade or disable takes effect at once.
- A token never has more than a password login.
- Token format: `mu_pat_<32 random bytes base62>` / `mu_app_<…>`. Stored as
  **SHA-256 hash** + 8-char display prefix. Shown **once** at creation.
- Optional expiry (never / 30 / 90 / 365 days). `last_used_at` + `last_used_ip`
  (throttled to one write per minute).
- **Password login stays** as the fallback: full role rights, as today.

There are no "user-less" global app keys: a global app still acts **as a user**.
For a kiosk or shared screen the admin makes a dedicated low-rights user and a
token for it. This keeps every request tied to a person and to their permissions.

### 2.1 Scopes

| Scope | Covers | Maps from actions | Min role |
|---|---|---|---|
| `library:read` | Browse/search movies, music, people, groups, images, metadata | `view:library` (GET, non-stream) | viewer |
| `stream` | Start/stop stream sessions, HLS/direct, subtitles, music streams, progress | `view:library` on stream/music-stream routes | viewer |
| `user:read` | Own history, watchlist, favorites, ratings, playlists, profile, notifications | `view:own-data` GET | viewer |
| `user:write` | Rate, comment, react, playlists, watchlist, favorites, profile, settings | `view:own-data` / `edit:own-settings` non-GET | viewer |
| `media:write` | Edit metadata, upload, delete movies/music, lyrics | `edit:movie`, `edit:media`, `delete:*`, `edit:lyrics` | contributor |
| `admin` | Admin routes | `admin:*`, `edit:app-settings`, `view:app-settings` | admin; **PAT only**, never granted to apps |

Presets in the UI: **Watch** (`library:read stream user:read`), **Watch &
interact** (+`user:write`), **Manage media** (+`media:write`), **Full**.

### 2.2 Scope enforcement

- `JwtAuthGuard`: a bearer value starting `mu_` → hash lookup (in-memory LRU,
  60 s, busted on revoke) → `request.user = { sub, role, scopes, tokenId, appId }`.
  Revoked / expired / user disabled → 401.
- `RequireActionGuard`: after the role check, if `request.user.scopes` is set,
  require the scope for the route: default from the action + HTTP method
  (table above); stream routes opt in with a new `@ApiScope('stream')`
  class decorator. No scopes (password JWT) = no extra check.
- Token-only denials return 403 `{ error: 'insufficient_scope', required }`.

### 2.3 Media URLs without long-lived secrets

Stream-session responses already return URLs. For token callers, add a
short-lived signed query param (`?st=<HMAC(fileId|tokenId|exp)>`, 6 h), the same
pattern as music offline URLs. Roku/TV players can fetch HLS segments without
headers, and the real token never goes into a URL. `?token=<jwt>` keeps working
for the web client.

### 2.4 Pairing flow for apps (TV-friendly, OAuth device-code style)

1. App: `POST /api/v1/apps/device/code {clientId, scopes}` →
   `{ deviceCode, userCode: "K7QF-2M9D", verifyUrl: "<server>/link", interval, expiresIn: 600 }`.
2. TV shows the code + URL (QR optional).
3. User opens `/link`, logs in, sees app name/icon/scopes, approves.
4. App polls `POST /api/v1/apps/device/token {deviceCode}` → `authorization_pending`
   until approved → `{ accessToken: "mu_app_…", scopes, user }`.

Optional later: authorization-code + PKCE redirect flow for web/mobile apps.

## 3. Data model

Replace the unused `api_keys` table (drop + create; it holds no rows):

```
api_tokens   id, user_id → users (cascade), app_id → api_apps (null = PAT),
             name, prefix, key_hash (unique), scopes (JSON), created_at,
             last_used_at, last_used_ip, expires_at, revoked_at
api_apps     id, client_id (unique, public), name, description, homepage_url,
             icon_url, allowed_scopes (JSON), official (bool), enabled (bool),
             created_by → users, created_at
device_codes id, device_code_hash, user_code (unique), app_id, scopes (JSON),
             expires_at, approved_by_user_id, token_id, created_at
```

App settings (`developer` blob, admin): `allowPersonalTokens` (default on),
`allowApps` (default on), `maxTokenDays` (0 = no cap), `minRoleForTokens`
(default viewer).

## 4. API surface

| Route | Who | Purpose |
|---|---|---|
| `GET/POST /me/tokens`, `DELETE /me/tokens/:id` | user (password session only) | Manage own PATs. Creating a token with a token is not allowed. |
| `GET /me/apps`, `DELETE /me/apps/:appId` | user | Connected apps; revoke all tokens of that app |
| `GET/POST/PUT/DELETE /admin/apps` | admin | App registry (allowed scopes, official, enabled) |
| `GET /admin/tokens`, `DELETE /admin/tokens/:id` | admin | All tokens, revoke |
| `POST /apps/device/code`, `POST /apps/device/token` | public | Pairing flow |
| `GET /apps/device/:userCode`, `POST /apps/device/:userCode/approve` | user | `/link` page |
| `GET /auth/whoami` | any token | `{ user, scopes, app }` — lets an app check its rights |

Also: rate-limit `POST /auth/login` and the device endpoints (per IP, e.g. 10/min).

## 5. Client UI

- **Settings → Developer** (every user): Tokens table (name, prefix, scopes,
  last used, expires, Revoke) + "New token" modal (name, preset/scopes,
  expiry → shows the token once with Copy). Connected apps list.
- **Settings → Developer** (admin extras): policy switches, App registry
  (create → shows `clientId`), all-tokens table.
- **`/link`**: enter code → approve screen.
- **Help** (new sidebar item, bottom group): `/help` overview,
  `/help/developers` (guide), `/help/api` (reference).

## 6. Help / Developer docs

- `/help/developers`: what the API is; choosing PAT vs app vs password login;
  making a token; scopes; pairing flow walkthrough; streaming (session →
  signed URLs → HLS/direct, progress reporting); errors (401/403
  `insufficient_scope`, 429); a minimal example (curl + a BrightScript snippet
  for Roku); links into `/help/api`.
- `/help/api`: collapsible sections — Auth, Movies, People, Groups, Streaming,
  Subtitles, User data (history, watchlist, favorites, ratings, comments,
  playlists), Music (browse, stream), Uploads, Admin. Each endpoint: method,
  path, scope, params, sample response.
- Source: a typed, hand-curated registry in `@mu/shared` (`api-reference.ts`),
  rendered by the page. A test checks every registry entry matches a real route
  (via Nest route metadata), so the docs can't drift silently. Only routes in
  the registry are "public API"; others may change.

## 7. Phases

1. **Tokens core** — schema, PAT CRUD, guard + scope enforcement, `whoami`,
   Settings → Developer (tokens), login rate limit. *The Roku friend switches to
   a PAT with the Watch preset.*
2. **Signed media URLs** for token callers.
3. **Apps + pairing** — registry, device flow, `/link`, connected apps, admin UI.
4. **Help pages** — sidebar item, `/help`, `/help/developers`, `/help/api` +
   registry + drift test.
5. Docs: `CLAUDE.md` (auth row), `docs/users-and-permissions.md` (scopes table),
   README.

## 8. Advice for the Roku app now (before Phase 1)

- Log in with `POST /api/v1/auth/login`, keep `accessToken`, send
  `Authorization: Bearer <token>`. On any 401, log in again.
- Use a dedicated **viewer** account if the app only watches.
- Movie list: `GET /api/v1/movies?page=&pageSize=`; detail `GET /api/v1/movies/:id`;
  playback: `GET /api/v1/stream/:movieId/start` → play the returned URL
  (HLS `…/manifest.m3u8` or direct) with `?token=<accessToken>` appended,
  since the Roku player can't send headers; report position with
  `POST /api/v1/stream/:sessionId/progress`.
