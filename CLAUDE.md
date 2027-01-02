# Mu

Self-hosted movie streaming and management platform.

## Project Structure

```
/                           # Project root
├── src/                    # Source code root (this is the pnpm workspace root)
│   ├── packages/
│   │   ├── server/         # @mu/server — NestJS + Fastify backend
│   │   ├── client/         # @mu/client — Preact + Vite frontend
│   │   └── shared/         # @mu/shared — Shared types and utilities
│   ├── plugins/            # Plugin directory (server + client code per plugin)
│   ├── scripts/            # Install, scaffold, and utility scripts
│   ├── deploy.sh           # Deploy script (pull, build, restart)
│   ├── stop.sh             # Stop server process
│   ├── restart.sh          # Restart without rebuilding
│   └── package.json        # Workspace root with all top-level scripts
├── data/                   # Runtime data (DB, config, logs, cache) — not in git
│   ├── config/config.yml   # Server configuration (port, API keys, media sources)
│   ├── db/mu.db            # SQLite database
│   └── logs/server.log     # Production server log
└── assets/                 # Static assets (logos, etc.)
```

## Tech Stack

- **Server**: NestJS 11, Fastify 5, TypeScript, Drizzle ORM, SQLite (better-sqlite3)
- **Client**: Preact 10, Preact Signals, Vite 6, SCSS Modules, HLS.js
- **Shared**: TypeScript types and utilities shared between server and client
- **Build**: Turborepo, pnpm workspaces
- **Linting**: Biome (tabs, single quotes, trailing commas, semicolons)
- **Streaming**: FFmpeg via fluent-ffmpeg for HLS transcoding, direct play for compatible formats
- **Package Manager**: pnpm 9.x
- **Node**: >= 20.0.0

## Development

All commands run from `src/`:

```bash
cd src

# Install dependencies
pnpm install

# Run dev (server + client concurrently)
pnpm dev

# Run server only (port 4000 by default)
pnpm dev:server

# Run client only (Vite dev server)
pnpm dev:client

# Build everything
pnpm build

# Lint and format
pnpm check            # biome check --write (lint + format)
pnpm lint:fix          # biome lint --write
pnpm format            # biome format --write
```

## Database

SQLite via Drizzle ORM. Single canonical DB at **`<projectRoot>/data/db/mu.db`** — relative paths in `.env` / config anchor to project root, not cwd, so the file is invariant to which command starts the server.

Schema files in `packages/server/src/database/schema/`.

```bash
cd src
pnpm db:migrate        # Apply schema (node scripts/migrate.js — RELIABLE)
pnpm db:push           # drizzle-kit push --force (introspection workflow only)
pnpm db:generate       # drizzle-kit generate migration SQL
pnpm db:seed           # Seed initial data
pnpm db:studio         # Open Drizzle Studio GUI
pnpm db:reset          # Delete canonical DB files (then run migrate + seed)
```

**Use `pnpm db:migrate` for ordinary schema changes.** It runs the inline migration script (`scripts/migrate.js`) which:
- Resolves the canonical DB path from `PROJECT_ROOT` (invariant to cwd).
- Applies `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ADD COLUMN` against that single DB.
- Warns if it spots stray DB files left over from the old cwd-dependent setup (`src/data/db/mu.db`, `src/packages/server/data/db/mu.db`).

`pnpm db:push` (drizzle-kit) is kept for the introspection workflow but isn't the primary path — drizzle-kit can silently no-op for additive column changes on SQLite, which is what burned us originally.

## Server Architecture

NestJS modules in `packages/server/src/`:

| Module | Purpose |
|--------|---------|
| `auth` | JWT authentication, user sessions. localBypass works only during initial setup; once a user exists, every request needs a JWT cookie. **Self-registration** (`registration.service.ts`): three admin switches stored as app settings — `registrationAllow` (default **off**), `registrationRequireApproval` (default on), `registrationRequireEmailVerification` (default off) — edited in Settings → Users. Public `GET /auth/registration-config` (drives the login page's Register button), admin `PUT /auth/registration-config`, public `POST /auth/register` and `GET /auth/verify-email?token=`. Sign-ups are always created as `viewer` with `approved`/`emailVerified` set from the config; `AuthService.login` rejects unverified/unapproved accounts *after* the password check (never leaks account state). Username/email uniqueness is case-insensitive and reported per-field. Password policy + username rules live in `@mu/shared` (`types/registration.ts` — `validatePassword`, `PASSWORD_RULE_TEXT`) so client and server can't drift; note it uses `REGISTRATION_PASSWORD_MIN_LENGTH` (8 + upper/lower/digit), distinct from the legacy `PASSWORD_MIN_LENGTH` (6) used by the self-service change form. Verification email is **stubbed** until a provider is configured — `EmailService.sendVerificationEmail` logs the link instead of throwing. |
| `api-access` | **Third-party API access** (`docs/help/developers.md`). Personal access tokens (`mu_pat_…`, `GET/POST/DELETE /me/tokens`, creation needs a password session), registered apps (`/admin/apps`, public `clientId`) with **device pairing** (`POST /apps/device/code` → member approves at client `/link` → `POST /apps/device/token` returns `mu_app_…`; `/me/apps` lists/revokes), admin policy `GET/PUT /admin/developer/policy` (`developer` setting), `GET /auth/whoami`. Tables `api_tokens` (SHA-256 hash, scopes JSON, revoked_at), `api_apps`, `device_codes` (replaced the unused `api_keys`). Request auth lives in `common/api-access/`: `ApiTokenVerifier` (used by `JwtAuthGuard`; effective scopes = token ∩ current role ∩ app allowed), scope enforcement in `RequireActionGuard` via `requiredScope()` + `@ApiScope()` (`@mu/shared` `permissions/scopes.ts`). **Media tokens**: `GET /stream/:movieId/start` by a token caller returns `mediaToken` + URLs with `?token=` (6h JWT `type:'media'`, one movie's `/api/v1/stream/*` only, dies with its API token); HLS manifests propagate `token`/`shareToken` to segment URIs (`propagateUrlCredential`). Share links and media tokens share `MovieScopeResolver`. `RateLimiterService` (common) guards login/register/pairing (429), keyed on `req.ip` — Fastify `trustProxy` trusts only loopback (the local nginx; override with `MU_TRUST_PROXY`), so a client-sent X-Forwarded-For can't dodge the limits. See `docs/users-and-permissions.md` § API tokens. |
| `help` | In-app help pages = Markdown in `docs/help/*.md` (title = first `#`, order overview → developers → api). `GET /help`, `GET /help/:slug?format=json|md|html` (HTML via `@mu/shared` `renderMarkdown`, escape-first, safe links). Client `/help`, `/help/:slug` (`pages/help/HelpPage.tsx`; `api` renders its `##` sections collapsible). `help/__tests__/api-reference.spec.ts` fails if `api.md` documents a route that doesn't exist or lacks a **Scope:** line — update `api.md` with route changes. |
| `features` | Feature flags `movies` / `music` (`FeatureFlagsService`, `@Global`). Resolution: `features` app setting → `features.*` config (env `MU_FEATURE_MOVIES` / `MU_FEATURE_MUSIC`) → `DEFAULT_FEATURE_FLAGS`. Public `GET /features`, admin `PUT /features` (emits `WsEvent.FEATURES_CHANGED`). `@RequireFeature('music')` + global guard → 404 when off. Setup page persists the choice (`enableMovies`/`enableMusic`/`musicPaths`). Disabling keeps data. |
| `users` | User management. Admin-only CRUD with last-admin protection (cannot demote/delete the only admin). `POST /users/:id/approve` clears a self-registered account's approval **and** email gates (so approval works even with email unconfigured); admin-created users bypass both gates. The list exposes `approved`/`emailVerified` so the panel can badge "pending approval" / "unverified". |
| `common/permissions` | Three-role model (`admin`/`contributor`/`viewer`) + `PermissionsService` + `@RequireAction(action)` decorator + global `RequireActionGuard`. See `docs/users-and-permissions.md`. |
| `library` | Media source scanning, file discovery. **Kind-pluggable**: `media_sources.kind` (`video`\|`audio`); `ScannerService` is the scan orchestrator — it walks a source with the `MediaImporter` registered for its kind (`library/importers/`: `ImporterRegistry`, `VideoImporter` = all movie ingest logic) and skips kinds with no importer or a disabled feature. The watcher builds its extension set per source from that importer. `GET /sources?kind=`, `POST /sources {kind}` (overlap with the other kind → `warning` field, not rejected), `PUT /sources/sync {paths, kind}` only touches that kind. **Direct uploads** (`library-upload.{service,controller}.ts`, `edit:movie` = contributor/admin): `POST /library/upload` streams one file per request (multipart, fields before file) to `<sourcePath>/<relativePath>` — folders rebuilt verbatim; never buffered (50GB cap, `MAX_UPLOAD_BYTES`); path-traversal guarded; `preflight` rejects existing names; `finalize` enqueues a scan + emits `WsEvent.UPLOAD_COMPLETED`. `POST /library/upload/detect {sourceId, files:[{relativePath,size}]}` pre-checks an upload: per video file the parsed title/year, whether the scan will index it (`isExtrasPath`, `VideoImporter.minFileSizeBytes`) and the best TMDB match; the client turns indexable ones into **"Uploading" placeholder cards** at the top of the Library (`state/uploadingMovies.state.ts`, `components/library/UploadingMovies.tsx`: Uploading N% → Processing… → replaced by the real card). Processing placeholders survive a reload (localStorage, reconciled with `GET /library/upload/pending` on load and on WS reconnect; that list is the caller's own uploads, admins see all, and written-but-never-finalized files drop out after 2h). Real cards (grid, list, large, Known For, Discover) show `ProcessingBadge` while a `pre-transcode`/`convert-mp4` job is queued or running (`state/processing.state.ts`: `GET /jobs/processing-movies` + `job:queued`/`job:started`/`job:completed`/`job:failed`, refetched on WS reconnect). The server tracks each written video path of a finalized upload and emits `WsEvent.UPLOAD_IMPORTED {uploadId, relativePath, movieId}` once its `movie_files` row exists, or `movieId: null` ~20s after the source scan completes without it (skipped). Movies get `movies.uploaded_by` (uploader id) via a `LIBRARY_MOVIE_ADDED` listener matching the written path. **nginx must allow it**: `client_max_body_size 0` + `proxy_request_buffering off` (set by `nginx-setup.sh`). **Stats** (`library/stats/`): `GET /library/stats` (`view:library`) → `LibraryStats` (`@mu/shared` `types/library-stats.ts`) — years/decades, genres, cast (top 5 / top 10 / any billing), directors, writers, studios, keywords, languages, countries, certifications, runtime + rating ranges, added per month, file formats, most watched, field coverage. Counts are *titles* (series/collection = 1, same TMDB id = 1); genres normalized (`normalizeGenres`, aliases like Sci-Fi → Science Fiction); id-less cast entries join the same-name id'd person. Built in JS over one query (~0.5s), cached until a movies/metadata/files/play_history fingerprint changes (checked every 30s). Client `/library/stats` (`pages/LibraryStats.tsx`); every row links to `/person/:key` or `/library?<filter>`. The movie-list filters live in `movies/movie-list-filters.ts` (`movieAttributeConditions`, shared by both list paths): genre (alias-aware), rating min/max + `ratingSource`, `cast`(+`castDepth`, +`castName` to also match id-less entries of that name), `director`, `writer`, `studio`, `keyword`, `language`, `country`, `contentRating`, `resolution` bucket, `videoCodec`, `audioCodec`, `hdr`, `addedFrom/To`. The Library page reads/writes them in its URL (`state/libraryUrlFilters.ts`, `LIBRARY_URL_FILTER_PARAMS`) and shows removable chips (`ActiveFilterChips`); the Filters panel has a **Director** combobox (`DirectorFilterInput`, suggestions from `GET /movies/directors`). |
| `movies` | Movie CRUD, detail endpoints |
| `metadata` | TMDB/OMDB metadata fetching |
| `stream` | HLS transcoding, direct play, subtitle management |
| `plugins` | Plugin system (load, enable, API registry) |
| `jobs` | Background job queue (pre-transcode, scans). Pluggable backend: `in-memory` (default) or `bullmq` (Redis). |
| `providers` | Provider platform — registry, credentials, rate limiter, audit log. Powers Connections settings page. |
| `recommendations` | Strategy-based similar-movies / personalised / trending. Uses provider platform for external sources. |
| `admin` | Admin-only endpoints |
| `remote` | Remote server federation |
| `settings` | App-wide settings |
| `media` | Poster/backdrop image proxying |
| `uploads` | Public user-file store. `UploadsService.saveImage(buffer, mime, subdir)` writes under `<dataDir>/uploads/<subdir>/` and returns a `/uploads/...` URL served verbatim by Fastify static (`main.ts`). Avatars use `avatars/`; reuse the pattern for future chat/comment media. `@Global`. Feedback attachments (image/video) use `feedback/`. |
| `stream/memory-cache` | **Page-cache residency manager** (`MemoryCacheService`, `@Global`). Movie files are NEVER buffered into the Node heap (multi-GB → OOM). Instead it works WITH the OS page cache: `touch(path)` warms a file into RAM (`vmtouch -t` = `fadvise(WILLNEED)`, or a sequential-read fallback) on play / sprite / convert; bounded by the `encoding.memoryCacheMaxGb` admin budget, it evicts the LRU file (`vmtouch -e` = `fadvise(DONTNEED)`). `forget(path)` releases a converted/deleted original. **Disabled (no-op) unless the admin sets the GB budget** in Settings → Encoding ("Maximum Cache Memory"). Status at `GET /stream/memory-cache/status`. Needs `vmtouch` for active eviction (`sudo dnf install vmtouch`); warm-only without it. |
| `people` | Canonical person rows (TMDB-backed, cached). Powers `/person/:key` detail page; key format: `tmdb:<id>` or `name:<slug>`. The slug is `slugifyPersonName` (`@mu/shared`, used by server + client) — accents fold to the base letter (`Iñárritu` → `inarritu`). Metadata ingest stores each TMDB director as a `name:<slug>` stub with its TMDB id (`people/person-stubs.ts`, no API call); the page then fetches by id. A `name:` key with no id resolves via the library (cast credit id, or the movie's TMDB crew) then TMDB search (exact slug match only); a miss is stamped `metadata.notFoundAt` (view `notFound`, retried after 7 days). Admin job `people-resolve-missing` (`POST /people/admin/resolve-missing`, Admin → "Resolve Missing People"): stubs for every library director without an id + retry of not-found rows. |
| `entities` | Polymorphic entity core (`@Global`, pulled in via `CommonModule`). `EntityResolverRegistry` (`register(type, {exists, summary})` — movie/person register in their modules' `onModuleInit`); `EntityLifecycleService.purge(ref)` deletes the entity's rows from `entity_ratings`, `entity_comments` (reactions cascade), `play_history`, `entity_watchlist`, `playlist_items`, `favorites` — these tables have **no FK to movies**, so every movie hard-delete must call it; `EntityRatingsService`. Generic routes: `GET/PUT/DELETE /entities/:type/:id/rating`, `GET /entities/:type/:id/rating-summary`, `GET/POST /entities/:type/:id/comments` (404 on unknown type/id). `GET /entities/:type/:id/ratings` lists every member's rating (name, avatar, rating, date; latest first). **Mu rating**: `movies.mu_rating` / `mu_rating_count` cache the member average + count — `RatingsService` (movies) recomputes one movie on every `EntityRatingsService.onChange` and all movies once at boot; list + detail movie rows carry `muRating`/`muRatingCount`. **Rating display**: per-user toggles per provider (`RATING_PROVIDERS` in `@mu/shared`: `mu`/`imdb`/`tmdb`/`rt`/`mc`) at `GET/PUT /settings/rating-display` (user_settings `ratingDisplay`); the admin `rating.showExternalRatings` switch hides all external providers for everyone. Client `state/ratingDisplay.state.ts` (`shownRatings`) gates `MovieScoreChips`, `ExternalRatings` and `ResultCard`; the movie page's Mu badge (shown when someone other than the viewer rated) opens `MemberRatingsModal`. All user-data code reads/writes only these polymorphic tables (movies use `entity_type='movie'`); the old movie-only tables (`user_ratings`, `movie_comments`, `comment_reactions`, `user_watch_history`, `user_watchlist`, `playlist_movies`) are unused and get dropped in a later release. |
| `favorites` | Polymorphic favorites (person/movie; artist/album/track accepted via `entityId` + resolver registry). Per-user in-memory key cache busted on mutation; `GET /favorites/keys` for client hydration. |
| `imdb-datasets` | Local IMDB bulk-dataset syncs (`title.ratings` + `title.basics` movie subset → `imdb_ratings`/`imdb_titles`, ~250MB). Nightly 3AM job, **idle-gated** (`idleOnly` jobs wait until no other job runs). Enable via `imdb.datasets.enabled` setting OR `MU_IMDB_DATASETS=1` env. `LocalImdbSearchService` powers instant offline title search (rating/genres inline) in the metadata search modal + federated search (`imdb` source). |
| `search` | Federated search (movies + people + **music**) over local DB + TMDB + OMDB + Trakt / MusicBrainz (+ Last.fm / Discogs when credentialed). SSE-streaming via `@Sse('/search/{movies\|people\|music}/stream?q=')` with JSON fallback (`GET /search/{movies\|people\|music}?q=`); music routes 404 when the music feature is off. All three run on one orchestrator (`runFederatedSearch`, `federated-search.orchestrator.ts`); sources are declared per domain in `SearchSourceRegistry` (`register('movie'\|'person'\|'music', source)`). Persistent 7d `search_cache` table keyed by (type, normalized_query, source). |
| `feedback` | User feedback. `POST /feedback` (any authed user, multipart with optional `screenshot` image stored inline as a base64 data URL); `GET/DELETE /feedback[/:id]` admin-only (`admin:server`). New feedback fires an `EmailService` admin notification (fire-and-forget). `feedback` table. |
| `notifications` | Generic notifications — per-user (`user_id` set) and system-wide (`user_id` null, shown to all, stored once). `notifications` table (`type`, open `data` JSON, `read`). `NotificationType` enum in `@mu/shared` with a client-side per-type formatter (`utils/notification-format.ts`) → message + link. WS-pushed per-recipient (gateway routes `NOTIFICATION` by `data.userId`; clients `register` their userId). Comment replies + reactions auto-create notifications for the comment author. Admin `POST /notifications/system` creates announcements. Client: bell + dropdown in the header, toast on new ones. |
| `music` | **Optional Music feature** (`docs/music-support-plan.md`; flag `music`, default off). `AudioImporter` (MediaImporter for `kind='audio'` sources) reads tags (`ingest/tags.ts`, music-metadata) → `MusicCatalogService.ingest` (artists/albums/tracks/track_files; album grouping key `tags+folder` = `tf:<album>|<folder>` (no album artist — partially tagged rips used to split; ingest also falls back to same folder + norm title, and `MusicAdminService.mergeFolderDuplicates()` heals old splits at boot); compilation promotion to "Various Artists"; content-addressed art via `ArtworkService`). `MusicJobsService` registers `music-waveform`, `audio-transcode` (I/O-heavy), `music-cache-evict` (hourly LRU over `transcodeCacheMaxGb`), `music-metadata`, `music-lyrics`. Streaming is **progressive HTTP, never HLS**: `GET /music/stream/:trackId/start?caps=&profile=` → stateless `AudioStreamSession` whose `streamUrl` is `/music/files/:trackFileId?p=&c=` (original if the browser decodes it, else a cached transcode under `<cacheRoot>/music/<fileId>/<profile>.<ext>`). **Transcode policy** (`playability.ts` `planStream(…, policyOf(settings))`): unplayable formats → lossy **AAC** at `fallbackProfile` (default `high`, 192 kbps); FLAC only when `allowLossless` (default **off**) AND chosen — `lossless` requests act as `original` otherwise, and `MusicSettingsService` normalises any `lossless` setting away. `MusicAdminService.applyTranscodePolicy()` (on settings save + once 30s after boot) deletes FLAC copies the policy no longer wants and queues the right ones. Bitrate defaults 192/128/96 (migration `2026-10-music-bitrates-v2` moves untouched old 256/160/96 blobs). Qualities: `original`/`lossless`/`max`/`high`/`normal`/`low`; `max` = AAC `bitrates.max` (320) or MP3 V0 (`maxFormat`), never Opus. Hi-res rule (`isHiRes`): with `allowLossless`, unplayable >48k/>16-bit/DSD sources → FLAC at native rate (`flacRate`: DSD ÷16, cap 352.8k). Lossy output rate via `lossyRate` (≤48k, 44.1k family kept; Opus = 48k). Cache files are named by `cacheName(plan)` (`high-192.m4a`, `max-v0.mp3`, `lossless-176400.flac`), so bitrate/format changes never serve a stale copy. `AudioStreamSession` carries delivered `sampleRate`/`bitDepth`/`bitrateKbps`. AAC encoder = `libfdk_aac` when the ffmpeg build has it; progress goes to `play_history`. Waveform peaks: `GET /music/waveform/:trackFileId`. Browse: `/music/{albums,artists,tracks,genres,search,home}` + detail routes; art `/music/art/:id?size=` (immutable). Settings blob `music` (`GET`/`PUT /music/settings`). **Metadata** (`music/metadata/`, keyless; one shared `MusicBrainzClient` from `providers/sources/musicbrainz`, also used by soundtrack, 1 req/s): `music-metadata` job (per new album, idle-only) = MB release match (auto ≥0.80 + margin, else stored candidates in `album_match_candidates`) → CAA art if missing → artist bio/image via Wikidata/Wikipedia; `music-artwork`; `music-lyrics` (LRCLIB, never overwrites `source='user'`, misses cached 30d, gated on `fetchLyrics`). Routes: `GET /music/albums/:id/match-candidates[?refresh=1&title=&artist=]`, `POST /music/albums/:id/match {releaseMbid|releaseGroupMbid}` + `POST …/refresh-metadata` (`edit:media`), `POST /music/tracks/:id/lyrics/fetch` (`edit:lyrics`), admin `POST /music/admin/{scan,refresh-metadata[?scope=all],fetch-art,fetch-lyrics,reencode-unplayable,clear-cache}` → `{started,count}`. Every route `@RequireFeature('music')` → 404 when off. Music entities plug into the generic `entities` layer (resolvers + `cards`, rating aggregates). Playlists have `kind` (`video`/`audio`) with `/playlists/:id/items`. **Share links** (`music/share/`): `music_shares` row id = opaque token (`kind` track|album|playlist|queue; queue = JSON snapshot; expiry from `share.tokenExpiryDays`). Owner: `POST/GET /music/share`, `DELETE /music/share/:token`. Public (`@Public`, token = credential): `/music/public/:token` (+ `/tracks/:id`, `/stream/:id/start`, `/files/:fileId`, `/waveform/:fileId`, `/lyrics/:id`, `/art/:artId`) — every call is checked against the share's track set (`MusicShareService.assert*`). Client `/listen/:token` (`pages/listen/PublicListen.tsx`) sets `listenToken` (share.state) for the page's lifetime; `musicService` routes track/stream/waveform/lyrics to the public API while it's set, skips progress, rejects album/artist; `publicMode` suppresses login redirects + player persistence; the visitor's own queue keys are restored on leave. Movie `/watch` share flow is untouched. **Live refresh**: `MusicEventsService.changed({albumIds})` (importer, merge/split, metadata jobs, delete) coalesces ~1.5s → `WsEvent.MUSIC_LIBRARY_CHANGED` on channel `music`; client `state/musicLibraryEvents.state.ts` (`musicChange` signal) drives in-place refetch on Music home / library / album / artist pages. Client: browse mode (`state/browseMode.state.ts`), `pages/music/*`, audio adapter + `state/musicPlayer.state.ts`, Settings → Music. **Upload** (`music/upload/`, `edit:media`): `POST /music/upload` (+`targets`/`preflight`/`finalize`) — loose track → `<Artist>/<Album>/` from tags, folder verbatim, `.zip` via the built-in `zip-reader.ts` (zip-slip/count/size guards, no yauzl); finalize imports only written paths + stamps `track_files.uploaded_by`. **Offline** (`music/offline/`): `POST /music/offline/token` → 30-min HMAC URLs `/music/offline/files/:id?t=` (`@Public`, token = credential; honours `MusicSettings.offline`); `public/sw.js` serves `…/music/files/<id>` from the `music-offline` cache (keyed by track file id, Range/206); client `state/musicOffline.state.ts` (budget/LRU/Keep, Settings → Playback → Offline Music). |
| `soundtrack` | Movie soundtrack listings (the released album tracklist) via **MusicBrainz** — keyless, no provider-platform credentials. `MusicBrainzClient` self-throttles to MB's 1 req/sec policy (serialised promise chain) with a required descriptive `User-Agent`; searches releases tagged `secondarytype:soundtrack` by title, picks the best by Official-status + release-year proximity, fetches the chosen release's recordings. `SoundtrackService` caches per movie in `soundtrack_cache` (found 30d / miss 3d TTL) and de-dupes in-flight lookups. `GET /soundtrack/:movieId` (`view:library`) → `SoundtrackDto` (`@mu/shared`). Client: collapsible **Soundtrack** section on MovieDetail, lazy-fetched on first expand. This is the album tracklist, NOT songs-in-each-scene (no free API for that). |
| `email` | Outbound email (global module). Renders local HTML templates (`email/templates/*.template.ts` via `renderTemplate`) and sends via **Brevo OR Resend** (`email.provider`, fetch, no extra dep). `sendFeedbackNotification` → admin (needs `email.adminEmail`); `sendFeedbackReply` → the submitter (resolution/reply, throws on failure so the admin sees it). `isConfigured` = enabled+adminEmail (notifications); **`canSend`** = enabled + the provider's API key (replies — does NOT need adminEmail). `email.replyTo` sets Reply-To (e.g. ryan@…). Config keys: `email.enabled/provider(brevo\|resend)/fromAddress/fromName/replyTo/adminEmail/brevoApiKey/resendApiKey` in `config.yml` (secrets, not committed). Disabled no-op stub by default; never throws on the notification path. |
| `shared-sessions` | **Watch party** (`docs/shared-sessions-plan.md`). REST `/shared-sessions` (create/invite/join/leave/transfer-admin/end/settings/messages/ice-config) + WS relay in `EventsGateway` (command/chat/signal/presence on `session:<id>`, authorized via `SharedSessionRelay` against the socket's verified identity). **Online roster**: the gateway tracks live sockets per `session:<id>` room and pushes `session:presence {sessionId, online}` on every room join/leave/drop (full list; `SharedSessionMemberView.connected` in REST views); a refused `user:`/`session:` subscribe gets `subscribe:rejected` and the client reconnects — the socket's identity is fixed at connect, so `wsService.reconnect()` runs after login/setup/logout (a pre-login socket stayed anonymous = no invites/presence). **Chat images**: `POST /shared-sessions/:id/chat-image` (multipart, GIF/PNG/JPEG/WebP by magic bytes, ≤8 MB → `/uploads/chat/`), then `imageUrl` on the chat message (`shared_session_messages.image_url`); comments use `POST /comments/image` → `/uploads/comments/` + `entity_comments.image_url` (`uploads/image-upload.ts`: sniff, `isOwnAttachmentUrl`, `readSingleFilePart`). Client `components/player/session/*`: `SessionRoster`, `ChatPopups` (pop-ups + image over the movie), `session-voice-reactions.ts` (ducking via `duckMultiplier` in player.state → video engine gain; auto-subtitles while others talk). Per-user toggles (UI settings, Session Settings → My settings): `mu_session_chat_popups` (on), `mu_session_chat_image_overlay` (on), `mu_voice_duck` (off), `mu_session_auto_subtitles` (off). |

### Job Backend (pluggable)

`JobManagerService` is an abstract class. Concrete implementations:

- `InMemoryJobProvider` (`jobs/in-memory-job-provider.ts`) — default. Single-process priority queue + toad-scheduler. Zero external deps.
- `BullMqJobProvider` (`jobs/bullmq-job-provider.ts`) — Redis-backed via [BullMQ](https://docs.bullmq.io). Persistent, supports horizontal scaling. **Opt-in and NOT installed by default**: `bullmq` is an *optional peer dependency* (skipped by `pnpm install`), and the provider `await import`s it through a variable specifier so TypeScript doesn't require it at build time. Enabling = `cd packages/server && pnpm add bullmq` + `jobs.backend: bullmq`; without the package, startup throws a message naming the fix. Note the `jobs` block only reaches the app because it exists in `config.schema.ts` — zod strips unknown keys, so any new config section must be declared there.

Selected at bootstrap via `jobs.backend` in `config.yml` (`in-memory` or `bullmq`). Prod runs **in-memory**; BullMQ ignores the two-tier I/O caps below, so a single-box install should stay on the default. The factory in `JobModule` instantiates the chosen backend; callers always inject `JobManagerService` and never know which one is active.

**Two-tier concurrency (in-memory provider).** `encoding.maxConcurrentJobs` (default 2) caps total running jobs; `encoding.maxConcurrentIoJobs` (default **1**) is a *second, lower* cap that applies only to whole-file disk-heavy types (`sprite-sheet`, `pre-transcode`, `convert-mp4`). Per-type metadata (`ioHeavy` / `encode` / `feature`) lives in the **`JobTypeRegistry`** (`jobs/job-type-registry.ts`, process singleton) — register new job types there (library types register at load in `library-jobs.service.ts`); an unregistered type runs as a light job. Jobs whose spec has `feature: 'music'` are also capped by `music.maxConcurrentJobs` (default 2). Job records / list API carry `feature`. `processQueue` scans the priority queue and skips a heavy job that's blocked by the I/O cap, still running light jobs (metadata/scan) past it — so a fresh-scan burst of sprite/transcode work serializes off one HDD instead of thrashing it and starving playback. Both are set in `Settings → Encoding`. (BullMQ uses its own per-queue concurrency and ignores these.)

To run additional worker processes (BullMQ only):
```bash
cd packages/server && pnpm worker:prod    # local
docker compose --profile workers up        # docker
```

### Provider Platform (`providers` module)

Cross-cutting framework for external integrations (TMDB, Trakt, OpenAI, Anthropic, …). Key pieces:

- `ProviderRegistry` — lookup by capability (`recommend`, `enrich`, `embed`, `rerank`, `explain`).
- `ProviderCredentialsService` — DB-backed credential storage with masking. **Secrets never live in config.yml or this repo.** Managed via `Settings → Connections`.
- `RateLimitService` — declarative `RateLimitSpec` per provider, persisted token-bucket state, monthly USD budget enforcement.
- `ProviderEventsService` — append-only audit log (call/error/rate_limit/budget_exhausted). Powers dashboard sparklines.

Adding a new external source = one class implementing `Recommender` / `Enricher` / `Embedder` / `LLMClient` + `@RegisterProvider()` decorator. Registry pickup + admin UI form generation is automatic.

## Client Architecture

Preact SPA in `packages/client/src/`:

| Directory | Purpose |
|-----------|---------|
| `pages/` | Route-level components (Library, MovieDetail, Settings, etc.) |
| `components/` | Reusable UI (player, movie cards, modals, common elements) |
| `state/` | Preact Signals global state (library, player, auth) |
| `services/` | API client services (movies, auth, plugins, etc.) |
| `audio/` | Web Audio API engine (EQ, compressor, dry/wet mix) |
| `hooks/` | Custom hooks (useUiSetting for localStorage persistence) |
| `plugins/` | Client-side plugin system (slot manager, client loader) |

The player is a persistent overlay (no route), managed by `globalPlayer.state.ts`. Video element stays in the DOM across mini/full transitions.

**Browse mode (Movies | Music).** `state/features.state.ts` loads `GET /features` at start (refreshed on the `features:changed` WS event); `state/browseMode.state.ts` holds the mode (UI setting `browse_mode`, forced when only one feature is on, and the URL wins — `/music*`, `/album|artist|track/:id` set music, movie routes set movies). The TopBar segmented toggle, Sidebar/MobileNav items (`NavItem.mode`), header search (`MusicSearch` in music mode) and the shared `/playlists`, `/favorites`, `/history` pages all follow it; `/` forwards to `/music` in music mode. Music pages live in `pages/music/*` behind `MusicGate` (redirects when Music is off). Shared entity components take an `entity: EntityRef` prop (not `ref` — Preact reserves it): `EntityRating`, `EntityPlaylists` (`MoviePlaylists` wraps it), `EntityOptionsMenu` (per-type action registry), `CommentsPanel entity=…`, `FavoriteButton entityType="album" entityId=…`. Generic endpoints used: `/entities/:type/:id/{rating,rating-summary,comments}`, `/playlists/:id/items`, `/playlists/by-item/:type/:id`, favorites with `entityId` + `entityKeys` in `/favorites/keys`.

## Plugin System

Plugins live in `src/plugins/<plugin-id>/` with both server and client code:

```bash
# Scaffold a new plugin
pnpm plugin:generate my-plugin

# Generate typed client API from plugin schema (server must be running)
pnpm plugin:generate-client-api my-plugin
```

Each plugin has: `manifest.json`, `index.ts` (server), `client/index.tsx` (client UI slots).

## Configuration

Server config at `data/config/config.yml` (created on first run or by install script). Contains:
- Server port
- API keys (TMDB, OMDB, OpenSubtitles)
- Media source paths
- Auth settings
- `email` (optional): `enabled`, `provider` (`brevo`), `fromAddress`, `fromName`, `adminEmail`, `brevoApiKey` — for admin feedback notifications. Off by default; the Brevo key is a runtime secret kept here (config.yml is not committed).
- `cache.dir` (env `MU_CACHE_DIR`): cache root. When set, **all** caches (streams, images, sprites, subtitles, hot) anchor under it — point at an SSD/NVMe to keep cache I/O off a media HDD. Resolved in `config.loader.ts`; subdirs (`cache.streamDir`, `cache.subtitleDir`, `cache.hot.dir`) derive from it unless explicitly overridden.
- `cache.hot.*`: NVMe hot cache (`stream/media-cache/media-cache.service.ts`). `enabled`, `maxGb` (300), `slowDrives` (e.g. `["D:"]` — only stage HDD sources), `watchedTtlHours`/`unwatchedTtlHours`/`idleTtlHours`. See gotcha below.

## FFmpeg

Required for transcoding. On Windows, auto-detected at `C:/ffmpeg/ffmpeg.exe`. On Linux/macOS, must be on PATH or at `/usr/bin/ffmpeg`.

Install scripts: `src/scripts/install.sh` (Unix release installer), `src/scripts/install.ps1` (Windows), and **`src/scripts/setup-fedora.sh`** — the full Fedora/NVIDIA workstation setup that operates on a cloned repo (RPM Fusion + NVENC ffmpeg, NVIDIA driver, `video`/`render` groups, `.env` import, schema migrate, NVENC smoke test, firewall, `mu.service`). Idempotent; checks the DB and only creates the schema if missing (a copied `mu.db` is preserved). Both Unix installers now run `db:migrate` so the schema exists before first start (a fresh DB's admin is created via the Setup page — no default credentials are seeded).

## Setup, Service & nginx Scripts

Self-host convenience scripts (run from `src/`; documented in `README.md`):

- **`setup.sh`** (`pnpm setup`) — one-shot from a fresh clone: prereq checks → `pnpm install` → `pnpm build` → `pnpm db:migrate` → optional service install.
- **`scripts/service.sh`** (`pnpm service <install|uninstall|status|start|stop|restart|enable|disable|logs>`) — manages Mu as a systemd **user** service (`~/.config/systemd/user/mu-server.service`). User-scoped because the app lives under `/home` (`user_home_t`): SELinux forbids a **system** service (`init_t`) from exec'ing the nvm node / reading `.env` there (`203/EXEC`), even as root. Linger (`loginctl enable-linger`) gives boot-start; logs to the journal; unit uses `RequiresMountsFor` on data+cache so it waits for removable drives instead of shadowing an unmounted mount. `install` (and `pnpm service harden` for existing installs) also writes a sandbox drop-in `mu-server.service.d/20-hardening.conf` (NoNewPrivileges, RestrictSUIDSGID, PrivateTmp, LockPersonality, RestrictRealtime, SystemCallArchitectures=native, ProtectKernelTunables, ProtectControlGroups) — deliberately **no** ProtectClock/PrivateDevices/DeviceAllow (closed device policy kills NVENC) and **no** ProtectSystem (admin-added media folders must stay writable). All ffmpeg/ffprobe inputs get `SAFE_INPUT_OPTIONS` (`common/ffmpeg-input.ts`: `-protocol_whitelist file,pipe`) so crafted media can't make ffmpeg fetch URLs or read other files. `uninstall` removes only the unit (not app/data) — distinct from `scripts/uninstall.sh` which removes the whole install.
- **`scripts/nginx-setup.sh`** (`pnpm nginx:setup -- [--domain --port --client-dir --letsencrypt --email --no-static --yes]`) — creates an nginx reverse-proxy site, optional Let's Encrypt (webroot authenticator: `^~ /.well-known/acme-challenge/` served from `/var/www/certbot`, since the catch-all proxy would otherwise return the SPA to the challenge). Fedora-first (then Debian/Ubuntu, macOS, Windows best-effort). Sets the `httpd_can_network_connect` SELinux boolean (else proxy 502s); serves the client's `/assets/` from disk **only when the nginx user can read them**, else auto-falls back to pure proxy (the home-dir / `user_home_t` case — the node server serves its own static). LE needs DNS→host + router-forwarded **80 and 443 (pointed at nginx, not the app port)**.
- **`scripts/autodeploy.sh`** (`pnpm autodeploy <install|uninstall|status|start|stop|restart|logs|run>`) — installs the `mu-autodeploy` user service running `auto-deploy-watch.sh` (push-to-deploy; see Production Server § below). Cross-platform watcher; restarts the `mu-server` user service on Linux. Skips deploy when the working tree is dirty.
- **`scripts/deploy-fedora.sh`** (`pnpm deploy [-- --no-push]`) — low-downtime **manual** deploy to the Fedora box, the synchronous counterpart to the auto-deploy watcher. Pushes the current branch, then over one SSH session: pauses `mu-autodeploy` (no double-deploy), `git reset --hard`, **builds while the old server keeps serving**, migrates, then a single fast `systemctl --user restart mu-server`, and waits for HTTP 200/401. Build-first + the bounded shutdown (below) make the visible gap a few seconds, not the old ~90s. Env: `MU_REMOTE_HOST`, `MU_REMOTE_PATH` (repo root), `MU_DEPLOY_BRANCH`, `MU_PUBLIC_URL`.

**Restart downtime — root cause + fix.** Deploy downtime was never the build (that runs while the old server serves) — it was the **restart**: `app.close()` would hang (toad-scheduler, chokidar watchers, ffmpeg stdio pipes, the WS server keep the event loop alive), so the process ignored SIGTERM, ate systemd's `TimeoutStopSec` (45s) → SIGABRT → another 45s → SIGKILL ≈ **90s of dead air**. `main.ts` now registers its own SIGTERM/SIGINT handler that runs `app.close()` but **force-exits after a 5s grace window** (`MU_SHUTDOWN_GRACE_MS`), and the unit sets `TimeoutStopSec=15` as a backstop. SQLite (WAL) is crash-safe, so the hard exit can't corrupt the DB. **Admin → Restart Server** (`POST /admin/server/restart`) under systemd (`INVOCATION_ID` set) runs `systemctl --user restart --no-block mu-server` (`MU_SYSTEMD_UNIT` overrides the name) — the queued job survives systemd stopping the process; a spawned `restart.sh` would die with the unit's cgroup. If systemctl fails it exits with code 75 (`common/shutdown-exit.ts`) so `Restart=on-failure` brings it back.

## Production Server

### Connection

```bash
ssh rw3iss@192.168.50.211
```

This is a Windows machine running Git Bash over SSH. Commands must be piped via stdin:

```bash
echo 'command here' | ssh rw3iss@192.168.50.211
```

### Remote Directory Layout

- **DEPLOY_DIR**: `/c/Users/rw3is/Documents/Sites/other/mu`
- **Deploy script**: `~/deploy.sh` (on the remote, pulls from this repo's main branch)
- **Server logs**: `$DEPLOY_DIR/data/logs/server.log`
- **PID file**: `$DEPLOY_DIR/data/mu-server.pid`
- **FFmpeg**: `C:/ffmpeg/ffmpeg.exe`
- **Server port**: 4000

### Deploying

> **⚠️ Current prod (Windows) does NOT use `deploy-remote.sh`'s restart path.**
> Prod runs in the **interactive desktop session (Session 1)** so NVENC can reach
> the GPU; the NSSM `mu-server` service was **deleted**. `deploy-remote.sh` /
> `deploy.sh` restart via `nssm restart mu-server`, which no longer exists and
> would relaunch in Session 0 (no GPU, wrong port). The canonical script below is
> kept for reference / the eventual Linux host, but on the current box deploy =
> sync + build + migrate, then **restart via the interactive "Mu Server" Task**
> (it executes in Session 1 even when triggered from SSH):
> ```bash
> # On prod, after git is synced + built + migrated:
> MSYS_NO_PATHCONV=1 schtasks /end /tn "Mu Server" 2>/dev/null || true; sleep 1
> powershell -NoProfile -Command "Get-Process node -ErrorAction SilentlyContinue | Stop-Process -Force"; sleep 2
> MSYS_NO_PATHCONV=1 schtasks /run /tn "Mu Server"   # lands in Session 1 (GPU)
> ```
>
> **Auto-deploy (push-to-deploy):** `src/scripts/auto-deploy-watch.sh` polls
> `origin/main` and runs the full sync→install→build (with the Turbo-cache
> `vite build` fallback)→migrate→restart flow on every new commit. It is
> **cross-platform**: on **Linux** it restarts the `mu-server` systemd *user*
> service and health-checks `http://127.0.0.1:4000/`; on **Windows (legacy)** it
> restarts the interactive "Mu Server" task. It **skips a deploy when the working
> tree is dirty** so local edits are never clobbered by `git reset --hard`.
>
> - **Linux (this box):** install as the `mu-autodeploy` user service with
>   `pnpm autodeploy install` (`scripts/autodeploy.sh` — also `uninstall|status|
>   start|stop|restart|logs|run`). Linger gives boot-start; it drives
>   `systemctl --user restart mu-server`.
> - **Windows (legacy):** wired as the "Mu Auto Deploy" logon Task via
>   `src/scripts/register-auto-deploy-task.ps1`.
>
> Log: `data/logs/auto-deploy.log`. With it running, just `git push` and the box
> updates itself within the poll interval (default 60s; `MU_DEPLOY_POLL_SECONDS`).

**The canonical script (reference / future Linux host) — `src/scripts/deploy-remote.sh`:**

```bash
# Canonical deploy: push current branch + remote deploy + external verify
bash src/scripts/deploy-remote.sh

# Skip the git push step (assume HEAD is already on origin)
bash src/scripts/deploy-remote.sh --no-push
```

That single command:
1. Refuses to run if the working tree has uncommitted changes.
2. Pushes the current branch to origin.
3. SSHes to prod and runs `src/deploy.sh`, which **force-syncs git to `origin/main`** (handles detached HEAD / leftover bisect state), reinstalls, rebuilds (always nukes `client/dist/` first to avoid Turbo's partial-restore bug), runs migrations, restarts the NSSM service, and verifies HTTP 200 locally on prod with one auto-retry.
4. After the remote returns, hits `https://mu.ryanweiss.net:4000/` externally and confirms 200.
5. Exits non-zero on any failure — never silently "succeeds" with a broken prod.

Environment overrides: `MU_REMOTE_HOST`, `MU_REMOTE_PATH`, `MU_PUBLIC_URL`.

#### Anti-patterns (do NOT do these)

The following ad-hoc forms used to be common; they all skip the canonical pipeline and have caused real outages (silent rollback to old commits, missing index.html, port-stuck restarts):

```bash
# ❌ Skips git pull — rebuilds whatever stale commit prod's git is on
echo 'cd … && rm -rf packages/client/dist && (cd packages/client && pnpm exec vite build) && nssm restart mu-server' | ssh rw3iss@192.168.50.211

# ❌ Calls deploy.sh but provides no external verification
echo 'cd /c/Users/rw3is/Documents/Sites/other/mu/src && bash deploy.sh' | ssh rw3iss@192.168.50.211
```

Always use `bash src/scripts/deploy-remote.sh` instead.

#### Other one-shots

```bash
# Restart without rebuilding
echo 'bash $DEPLOY_DIR/src/restart.sh' | ssh rw3iss@192.168.50.211

# Stop server
echo 'bash $DEPLOY_DIR/src/stop.sh' | ssh rw3iss@192.168.50.211

# View logs
echo 'tail -50 /c/Users/rw3is/Documents/Sites/other/mu/data/logs/server.log' | ssh rw3iss@192.168.50.211
```

### Deploy Flow (what `deploy.sh` does on the remote)

1. Stop the NSSM service; force-kill anything still holding port 4000.
2. `git fetch origin main && git checkout -f main && git reset --hard origin/main` — survives detached HEAD / local divergence.
3. `pnpm install` + `pnpm build` (Turborepo). `client/dist/` is **nuked first** so Turbo's partial-restore bug can't manifest.
4. If `dist/index.html` or `dist/assets/` is still missing post-build, falls back to a direct `pnpm exec vite build` and re-checks. Aborts non-zero if still bad.
5. Runs DB migrations (`scripts/migrate.js`).
6. Kills orphan Session-0 `node.exe` / `ffmpeg.exe`.
7. NSSM start; waits up to 15s for port bind; then `curl https://localhost:4000/` and confirms 200. If that fails, stops + kills orphans + retries once. If still failing, tails the log and exits non-zero.

## Coding Conventions

- Tabs for indentation, single quotes, trailing commas, semicolons (enforced by Biome)
- Line width: 100
- Server uses NestJS decorators and dependency injection
- Client uses Preact `class` attribute (not `className`)
- Client uses Preact Signals for state management, not React useState patterns
- SCSS Modules for component styling (`*.module.scss`)
- Text color/size via the themed text roles: `@include role-text(<role>, <size>)` / `role-size(...)` (`_mixins.scss`; roles page-title, section-title, label, body, subtext, card-title, button, input). Each role's color + size multiplier is editable per theme (Settings → Appearance → edit theme → Text / Text Sizes; `ThemeConfig.subtextColor` / `cardTitleColor` / `headingColor` / `textScales`, `TEXT_ROLES` in `@mu/shared`). See DESIGN.md § Typography.
- UI settings persisted to localStorage via `useUiSetting` hook

## Gotchas & Patterns

### Windows Production Server
- SSH commands must be piped via stdin: `echo 'cmd' | ssh rw3iss@192.168.50.211`
- NVENC hardware encoding fails with exit code 0xC0000142 (DLL init failure) — server auto-detects and falls back to software globally via `hwAccelBroken` flag
- FFmpeg paths must use forward slashes (`C:/ffmpeg/`) — backslashes fail with `existsSync`
- `stop.sh` grep pipelines need `|| true` to prevent `set -e` from killing deploy when port is already freed
- File paths with special characters (brackets `[`, multiple spaces) can cause FFmpeg failures

### Transcoding System
- Two modes: monolithic (legacy, single FFmpeg per movie) and chunked (new, independent chunks per movie)
- Chunked mode controlled by `useChunkedTranscoding` encoding setting (default: off)
- Chunk manager has its own priority queue separate from JobManagerService
- `validateCache()` must be fast — avoid per-segment `stat()` calls (use `.complete` marker trust)
- Pre-transcode jobs resume on startup; recently watched movies get priority 30 vs 45
- `getEncodingSettings()` is the single source of truth for codec settings — `hwAccelBroken` flag is checked there
- **MP4 direct-play conversion** (`stream/conversion/conversion.service.ts`): converts files to a faststart H.264/AAC MP4 so they direct-play natively (fixes EQ/Compressor — HLS `blob:` MediaSource silences Web Audio). `planConversion` decides per file: H.264→lossless remux; H.264+bad-audio→copy video, AAC audio; non-H.264→re-encode, **skipped** when predicted size > `originalSize × conversionGrowthThreshold` (default 1.25). `convertOriginalFile` (default ON) verifies the new file (ffprobe) then deletes the original and repoints the `movie_files` row; otherwise a cached `persistent/<fileId>/direct/direct.mp4` is served via the `direct/:fileId` route. Jobs: `JOB_TYPE.CONVERT_MP4` (HLS `pre-transcode` kept for the live cold path). New movies auto-convert when `autoConvertToMp4` is on; the whole existing library converts via the **Settings → Admin → Convert and Clear Cache** action (`POST /sources/convert-and-clear-cache`) — startup does NOT mass-delete originals. In-place conversion repoints the `movie_files` row **before** deleting the original (the watcher's unlink handler purges a movie whose last file vanishes — the old order deleted the movie and re-imported the new file as a new one). `movie_files.original_file_name` keeps the name the file had at import (set by the importer, carried through conversion renames; shown as "Original file" in File Info). Completion emits `WsEvent.STREAM_SUPERSEDED {movieId,fileId}`; `useVideoEngine` reloads the playing `<video>` at position onto the new source. **Caveat**: conversion maps first video + first audio only — audio is downmixed to stereo, and the MP4 has no subtitle streams. An in-place conversion therefore first copies every embedded **text** subtitle stream to a `<base>.<lang>[.forced][.sdh].srt` sidecar (`SubtitleService.exportTextTracksToSidecars`) and rewrites `subtitleTracks` to those sidecars + the existing external tracks (default flag follows its track); bitmap subtitles (PGS/DVD) cannot be kept. **Shrink oversized files**: `encoding.reencodeAboveMbps` (Settings → Encoding → "Shrink Files Above", 0=off) — `planConversion` returns action `shrink` for any H.264 file whose whole-file bitrate exceeds the ceiling (H.264 video is otherwise copied verbatim, so high-bitrate BluRay rips stay huge); `convertFile` re-encodes to AV1 (NVENC) or H.264 CRF, only when it would actually get smaller. **Dedup**: `convertFile` no longer writes a `(converted).mp4` sibling into the scanned dir when the canonical `<Title> (Year).mp4` already exists (that sibling used to be re-indexed by the scanner as a duplicate movie) — it skips with `reason: 'target-exists'`. "Re-encode Size Limit" was renamed "Re-encode Growth Limit" (`conversionGrowthThreshold`) — it's the don't-bloat guard, distinct from the shrink trigger.
- **Playback defaults** (`stream/play-defaults/`, `PlayDefaultsService` + `PUT /stream/defaults/:movieId/{video,audio}`, `edit:movie`): set from the movie page's File Info. **Video**: `movies.default_video` = `<fileId>` | `<fileId>:copy` | `<fileId>:original` (null = auto); `selectBestFile` honors the pinned file, and `servedCopy(file)` decides cached direct copy vs source for `determineStreamMode`, the `direct/:fileId` route and audio-variant builds (changing it clears the file's `audio-*` variants). `fileInfo.versions` (movie detail) lists each file, or for a file with a cached copy both `:copy` and `:original`. **Audio**: `default: true` on a track in `movie_files.audio_tracks`; startStream resolves explicit `audioTrack` > default track > preferred language > first. Audio variants (`audio-N/direct.mp4`) are built from the served copy, one STREAM_SUPERSEDED per build.
- **8-bit H.264 only**: every H.264 encode (HLS, CPU+GPU parallel `preTranscodeWithSoftware`, SW retry, MP4 conversion) forces `-pix_fmt yuv420p` — libx264 otherwise keeps a 10-bit source at 10 bits (High 10), which browsers can't decode (audio over black). 10-bit H.264 files are not direct-played (`determineStreamMode`) and `planConversion` re-encodes them (`h264-10bit`). Conversion now refreshes `video_bit_depth`/`video_profile` from the probe.
- **Player snippets** (`client/src/state/snippet-recorder.state.ts` + `SnippetDialog`): MediaRecorder capture of the playing video (MP4 when the browser can record H.264, else WebM). Flow: player settings menu **Record Snippet** starts a capture and turns on `snippetToolEnabled` → the toolbar record button (`controls/SnippetIndicator.tsx`) stays for the session: red/pulsing while recording (click = stop → dialog), dimmed when idle (click = reopen the stored clip, or record a new one when none; accent dot = clip stored). The dialog is non-dismissible (`Modal dismissible={false}`): **Close for now** / X hide it and keep the clip + trim (`snippetTrim`), **Discard** deletes the clip. The menu row reads **Hide Record Button** while the tool is on and removes the button + clip. WebM clips download as **MP4** via `POST /stream/snippet/mp4?start=&end=` (`stream/snippet/snippet.controller.ts`, multipart `clip`, ≤256MB, 2 at a time, libx264 veryfast + AAC, trim in the same pass, temp files deleted after reply); on failure the WebM downloads. Developer option **Settings → Playback → Burn Subtitles into Snippets** (`dev_snippet_burn_subtitles`) draws the showing cues onto the capture canvas using the subtitle appearance settings.
- **TV episodes: import + grouping** (`library/importers/video-importer.ts`, `grouping/`): `isExtrasPath` (title-sanitiser) skips bonus material (`Extras/`, `Featurettes/`, `Sample/`, `Trailers/`, `1c. Extras/`, `*sample*`/`*trailer*` files; a folder with a year or SxxEyy is kept) → status `skipped-extra`. Files with SxxEyy use a **20 MB** size floor and a **120 s** runtime floor (`EPISODE_MIN_*`) instead of `library.minFileSizeMB` / 300 s. A new episode whose `parseEpisodeKey` (normalized show + season + episode, from title or any file name) matches an existing movie within 10% / 2 min runtime is attached as another file (version), never a second movie. `stripMediaExtension` strips only known extensions — the old "1–4 chars after the last dot" rule cut the last word of dotted names (`South.Park` → `South`, `The.Last.of.Us` → `Last Of`). Display names keep the article (`displayTitle`). Group TMDB enrichment now adopts the TMDB name (parent + `<Show> - Season N` subgroups); `findExistingParent` also matches normalized names. In-place conversion names episodes `<Show> - SxxEyy.mp4`, rebuilt from the source file name when the stored title lost the show. The SxxEyy detector falls back to the stored title, then the folder name, when the file name has no show (`The - S01E08.mp4`). TMDB names are adopted only when equal or longer than the current name (`shouldAdoptName` — a weak match like "South Park" → "South" is ignored). **Episode titles** use one pattern, `<Show> - SxxEyy - <Episode Title>` (`buildPrettyTitle`, idempotent; repeated SxxEyy tokens dropped); a file named only `S01E02 Day of Days.mkv` takes the show from `showNameFromPath` (release folder cut at `S01`/`Season N`, or the parent of a `Season N` folder). Metadata `buildTitleQuery` takes the show from file name → title → series group name (`showHint`) → folder. A sxxexx episode joining a `collection` parent (multi-file detector, e.g. `Show Part 1…`) turns it into `series` so the TMDB TV lookup runs. **Repair job** `grouping-repair-series` (`POST /groups/admin/repair-series`, Admin → "Repair TV Series"): re-detect "Unknown Show" members + ungrouped episodes, rebuild cut-short names of non-TMDB parents from member file names, TMDB pass over all parents, merge parents by normalized name, retype mostly-episode `collection` parents to `series`, rewrite non-TMDB episode titles to the pattern, reset episode order (`group_episode_ordinal`) to the SxxEyy number (extras after), fold duplicate episodes per season (files move to the keeper, play history moves when the keeper has none).
- **NVMe hot cache** (`stream/media-cache/media-cache.service.ts`): on `WsEvent.STREAM_STARTED` for a **direct-play** session, if the source is on a slow drive (`cache.hot.slowDrives`) the full file is sequentially copied to `cache.hot.dir` (`<cacheRoot>/hot/<fileId>/source.ext`, `.part`→rename, size-verified, `media_cache` row `complete=1`). The `direct/:fileId` route serves the staged copy first (`getHotPath` → in-memory index, no DB on the hot path). Eviction is a scheduled job (`media-cache-evict`, 30 min): age policy (watched/unwatched/idle TTLs) + LRU under `maxGb`, never evicting a file with an active session. `markWatchedFully` fires from `updateProgress` when `completedNow`. Disabled by default — the staging copy itself reads the HDD once, so it's a net win only under concurrency.
- **Scheduled convert window** (`library/convert-sweep.service.ts`): the library-wide `CONVERT_MP4` sweep can be confined to a nightly window instead of running 24/7 (it saturates the media HDD → playback stutter). `encoding.convertSweep` = `{ enabled, startTime "HH:MM", durationHours }`, edited in **Settings → Encoding → Scheduled Conversion Window**. A 5-min `setInterval` enters the window → `enqueueConvertJobs()`, leaves → cancels pending/running convert jobs. Player buffer tiers (`useVideoEngine.ts` `BUFFER_CONFIGS`, default `large`) were bumped to absorb HDD seek stalls.
- **Library watchers self-heal** (`library/watcher.service.ts`): media sources live on **removable `/run/media` mounts** — a drive unmount/remount silently kills chokidar's watch (it keeps watching a dead inode). `ensureWatchersHealthy(reason)` reconciles live watchers vs enabled sources: creates missing, drops disabled/offline, and **re-arms on inode change** (remount), gap-rescanning any source that just (re)gained a watcher. It runs on startup, a **2-min periodic timer**, on source add/remove/update, and at the **start of both manual scan endpoints** (`POST /sources/scan`, `/sources/:id/scan`) so clicking "Scan" revives a dead watcher. Non-inotify filesystems (some FUSE/network shares): set `library.watchPolling` (+ `library.watchPollIntervalMs`, default 4000) — off by default since native inotify is far cheaper.
- **Subtitles** (`stream/subtitles/`): "Search Online" (OpenSubtitles/Subdl) **Download writes the file straight into the movie folder** (`<base>.<lang>[.<slug>].<ext>` via `SubtitleIngestionService.writeSidecar` — the `slug` is a slugified release name so **multiple same-language downloads coexist** instead of overwriting one `<base>.<lang>.<ext>`) + a row in `movie_files.subtitleTracks` JSON — never transient. `parseSubtitleFilename` folds the post-language segments into the track title (`EN · <release>`); `SubtitleTrackRow.fileName` holds the exact sidecar name (shown on hover in the Manage panel, drives precise per-file deletion + cleanup). **Default subtitle** is persisted there too: `SubtitleTrackRow.default` (at most one true), set via `PUT /subtitles/:movieId/:trackIndex/default`, surfaced in `listSubtitles` + the stream session's `subtitles[].default`. Client `restoreSubtitleChoice` auto-selects the server default when there's no per-browser `mu_subtitle_<movieId>` choice. **Admin cleanup**: `POST /subtitles/admin/cleanup-unused` (Settings → Admin → "Clean Up Unused Subtitles") deletes, for every movie with a default set, the *other* downloaded sidecar files (keeps embedded + the default). `setTracks` only persists `index/language/title/external/default` (drops `codec`/`forced`). Sidecars named by language (`Subs/English.srt`, `English(SDH).srt`) parse via `matchLanguageName`; `GET /subtitles/:movieId` heals old `und` rows and makes repeated labels distinct (`uniqueSubtitleLabels`: file name, else `#n`). The Manage panel marks the playing row by track index (session track id), not label. **Embedded track `index` is subtitle-relative** (importer numbers subtitle streams 0..n) → extraction maps `0:s:<index>` (it used to map `0:<index>`, i.e. the video stream, so stored embedded tracks never extracted). **Repair + backfill** (`subtitle-repair.service.ts`): admin `POST /subtitles/admin/repair-missing {download}` (job `subtitles-repair`, Admin → "Repair Missing Subtitles") drops stored embedded rows whose stream the file lacks; with `download`, files left without English join `subtitles.backfill.pending`, and job `subtitles-backfill` (queued + a 3-hourly tick) downloads the best English OpenSubtitles result per file until the quota is used up (406 → `SubtitleQuotaError`, or `remaining: 0`), saves `quotaResetAt`, and continues after the reset. Status: `GET /subtitles/admin/backfill`. Subdl needs `thirdParty.subdl.apiKey` in config.yml (free key at subdl.com/panel/api, sent as `?api_key=`; free tier: 2,000 requests + 50 downloads a day; without a key Subdl is skipped — it answers 403); the backfill prefers Subdl results to save the small OpenSubtitles quota and keeps going on Subdl while that quota is used up.
- **HEVC handling**: HEVC isn't browser-native, so by default it transcodes to an H.264 HLS *cache* (original kept). Two improvements: (1) **client HEVC direct-play** — the client sends `?hevc=1` when `canPlayType` says it can decode HEVC, and `determineStreamMode(file, {clientHevc})` serves HEVC-in-MP4 direct (native path, audio effects work); background callers omit it so a cache is still built for clients that can't (e.g. Chrome/Linux). (2) **`convertHevcToAv1`** (default off) — when on AND `getEffectiveHwAccel()==='nvenc'` (a genuinely usable GPU), `planConversion` returns `reencode-av1` and `convertFile` re-encodes HEVC→**AV1 MP4** (`av1_nvenc`, `-cq av1Cq` default 32) in place, with `-maxrate` capped at the source bitrate (a CQ encode of a low-bitrate 720p HEVC rip otherwise doubled) never on the CPU lane (that would make H.264), and AAC audio is copied (keeps size + 5.1). AV1 is ~HEVC-efficient (no H.264 doubling) and is DIRECT_PLAY for clients that decode it: the client sends `?av1=0|8|10` (canPlayType + MediaCapabilities, `services/stream.service.ts`) and `determineStreamMode` transcodes AV1 whose bit depth the client can't decode (Safari/iOS without AV1 hardware play audio over black). Safety net: `useVideoEngine`'s direct-play **no-video watchdog** — ~3s of playback with zero decoded frames → `markDirectPlayFailed` + reload with `?direct=0` (server never direct-plays that session). **10-bit AV1 is opt-in** (`encoding.av1TenBit`, Settings → Encoding "Keep 10-bit in AV1", default off — some browsers/GPUs draw 10-bit AV1 black while decoding it fine, so neither the caps check nor the watchdog catches it): off = AV1 conversions are 8-bit with HDR tone-mapped; an existing 10-bit AV1 file is kept and `planConversion` returns `reencode-av1` + `cacheOnly` → an 8-bit copy at `persistent/<fileId>/direct/direct.mp4`, which the `direct/:fileId` route serves **before** the hot-cache copy. HLS H.264 transcodes of **HDR (PQ/HLG) sources are tone-mapped** to SDR BT.709 (`transcoder/video-filter.ts`: zscale + hable, HDR detected per path via ffprobe `color_transfer`). NVENC needs an **interactive desktop session** on Windows (the Session-0 NSSM service can't access the GPU → "No capable devices found").

### Client Player
- Player is a persistent overlay (no route) — `globalPlayer.state.ts` manages lifecycle
- **Player adapters** (`state/player/`): `playMedia(ref: EntityRef)` resolves a `PlayerAdapter` by `entityMediaKind(ref.type)` (`videoAdapter` + `audioAdapter`; `playMovie(id)` is a thin wrapper). `activeKind` / `activeRef` / `activeAdapter` signals live in `globalPlayer.state.ts`. The adapter's `toolbar` (ordered `ControlGroupId[]`) drives `PlayerControls`, which is a thin composer over `components/player/controls/` (`CONTROL_GROUPS` registry; zones: `seek`|`waveform`, `title`|`trackTitle`, `transport`|`trackTransport` — `ZONE_GROUPS`; the rest go in the right cluster in order). Settings rows + submenus are a per-kind `SettingsMenuSpec` (`controls/settings/index.ts`). Queue-advance on `ended` goes through `adapter.onEnded()`.
- **Queue** (`state/queue.state.ts`): `QueueItem = { ref: EntityRef, title, subtitle?, artUrl?, durationSeconds? }`, one queue per `MediaKind` (video → `play_queue`, audio → `play_queue_audio`); legacy `{movieId,…}` entries migrate on load. Audio `audioRepeat` / `audioShuffle` are persisted and driven by the music toolbar.
- **Music playback** (`state/musicPlayer.state.ts` + `state/player/adapters/audioAdapter.ts`): one kind active in the shell at a time. `audioPlayback` owns two hidden `<audio>` elements (A/B): the next queue item is preloaded ~15s before the end and swapped in on `ended` (gapless, `music_gapless`). Elements join the AudioEngine bus only when an effect or ReplayGain (`music_replaygain`) needs Web Audio. Page entry points: `playTracks(tracks, startIndex, context?)`, `playAlbum(albumId, startTrackId?)`, `playArtist(id)`, `playTrack(track)`, or `playMedia(ref)`; plus `next()`, `previous()` (restart if >3s), `toggleShuffle()`, `cycleRepeat()`. Signals: `currentTrack`, `playbackContext`, `contextTracks`, `audioHistory`. While music is active `GlobalPlayer` renders `components/player/audio/AudioPlayerSurface` (art instead of video) and disables the video engine (`useVideoEngine(activeKind !== 'audio')`) so its frame loop doesn't fight the shared time signals. Starting a video suspends music (resumes on video close, `music_resume_after_video`); starting music while a video plays runs the interrupt action, then stops the video. Closing the audio player stops music. Persisted in `mu_audio_state`, restored paused.
- **Frozen-clock watchdog** (`components/player/playback-stall-watchdog.ts`): Chrome clocks playback from the audio sink, so a dead output (e.g. a USB DAC failing to start at its rate) freezes video at 00:00 on a black frame with no error. If time stays frozen ~4s while playing with ≥1s buffered, the player mutes; when Web Audio owns the element it calls `audioEngine.blockWebAudio()` (no attach for the rest of the page) and runs the audio-reset element swap. A toast tells the user to check the device and reload.
- **Volume**: mouse wheel over the video (and ↑/↓ in full mode) calls `nudgeVolume` (`state/volumeOsd.state.ts`) — step from Settings → Playback → Volume Step (`volume_scroll_step`, 1/2/5/10%, default 5), trackpad deltas accumulate per 100px — and flashes `VolumeOsd`.
- On refresh, always create a fresh stream session — never restore stale session from localStorage
- HLS.js recovery: MAX_FULL_RELOADS=3 prevents infinite retry loops; recovery timers tracked via ref for cleanup on destroy
- `durationSeconds` from server response overrides HLS-reported duration (which grows during live transcoding)

### NestJS Dependency Injection
- Cross-module service injection requires the service to be exported from its module AND imported in the consuming module
- Use callback registration pattern (not `forwardRef`) when modules have circular dependencies (e.g., JobController needing LibraryJobsService)
- `forwardRef` only works within the same module's providers

### Edit Tool & Deep Indentation
- The Edit tool can fail to match strings with deep tab nesting (13+ levels) — use Python string replacement via Bash as fallback
- Always verify edits applied correctly with Read or Grep after deeply-nested changes

### Federated Search
- SSE-streaming via NestJS `@Sse('/search/{movies|people}/stream?q=')`. EventSource auto-reconnects; orchestrator is idempotent per query.
- Client API: `useSearchStream` hook + `EntitySearchInput` / `MovieSearchInput` / `PersonSearchInput` components in `client/src/components/common/EntitySearchInput`. **Paging**: movie/person streams take `?page=` — page 2+ runs only sources marked `paged` (TMDB, 20/page; per-page `search_cache` key `<q>#page=N`; movie page 2+ marks library titles via `MoviesService.ownedIdsByTmdbId`) and `done` carries `hasMore`; the hook exposes `hasMore` / `loadMore()`. Local movie hits set `isOwned` false for bookmark/external stub rows. Local people search also scans library cast + directors JSON (`PeopleService.searchLibraryCredits`), so any credited person is found and `isOwned` = has a library credit (a visited person page alone doesn't count). Discover uses `components/discover/SeedSearch` (one box, both types, filters/sort/paging).
- Cross-source dedup: movie hits merge when they share any of `imdb:` / `tmdb:` / `local:` / `slug(title)|year` (`movieDedupKeys`), so an IMDb-only hit joins its TMDB hit; the client merges by the same aliases. **Discover seeds**: movie search hits seed as library id → `tmdb:` → `imdb:`; person seeds with no library film fall back to their 3 top TMDB movie credits (`PeopleService.topExternalMovieTmdbIds`, stub rows). Merge unions sources, prefers populated fields, keeps highest matchScore.
- Per-source 5s timeout; failing source emits `error` event but does not block others. Trakt is credentials-gated — silently no-ops when not configured.
- `search_cache` table keyed by hash(type, normalized_query, source). 7d TTL enforced at read time. Local DB results are **never** cached so newly-scanned movies appear immediately.
- **Orchestrator + registry**: a source is `{ id, phase: 'local'|'external', cache?: {type, source}, keepEmpty?, enabled?(), run(q, ctx) }`. Local sources run first, sequentially, uncached, no timeout; externals run in parallel under the 5s timeout; a fresh cache row is emitted as source `cache`; `run` returning `null` = silent skip. Dedup is multi-key (`dedupKeys(hit): string[]`) — hits sharing ANY key merge. Adding a source = `SearchSourceRegistry.register(domain, source)`; no orchestrator edit. The SSE event shape is unchanged.
- **Music search** (`federated-music-search.service.ts`): `MusicSearchHit {kind: artist|album|track, localId?, mbid?, …}`. Sources: local FTS5 (`MusicQueryService.search` + MBIDs from the catalogue), MusicBrainz artist / release-group / recording (three sources, each cached under its own `search_cache` type; they share the app-wide MB 1 req/s throttle via `MusicBrainzModule`), Last.fm (`provider_credentials` `lastfm.apiKey`) and Discogs (`discogs.token`) — skipped silently without credentials. Dedup: MBID → local id → normalised (artist, title, year) (tracks drop year, artists use name). Client: `useSearchStream('music')` (alias-key merge, since a hit gains its MBID mid-stream), `MusicSearchInput`, header `MusicSearch`; hrefs via `utils/music-links.ts`.
- Non-library MusicBrainz music: `/album/mb:<releaseGroupMbid>` and `/artist/mb:<mbid>` render stub previews (`pages/music/MbStubPages.tsx`, routed via `AlbumRoute`/`ArtistRoute`) from `GET /music/mb/release-group/:mbid` / `GET /music/mb/artist/:mbid` (`music/discovery/mb-preview.service.ts`, cached 7d in `search_cache` as `mbid:<id>`; cover from Cover Art Archive; "Open in library" when the MBID is owned). Non-library tracks link to their album stub.
- **Music Discover** (`music/discovery/`, `MusicDiscoveryModule`): `POST /music/discover {seeds:[{type,id|'mb:<mbid>'}], filters:{genre,yearFrom,yearTo,inLibraryOnly}, limit}` → `{artists, albums, tracks, strategies}`. Strategies: `local-content` (genre cosine 0.6 + artist overlap 0.25 + era 0.15, `discovery-scoring.ts`) and `listenbrainz` (keyless Labs similar-artists for seed artist MBIDs; fails soft), blended noisy-OR. The recommendations LLM rerank is NOT used — `AnthropicClient.rerank` is movie-shaped. `GET /music/discover/seeds` = favourites + recent albums. `GET /music/albums/:id/films` = soundtrack cross-link (exact `soundtrack_cache` release-MBID match, else soundtrack-looking title stripped of "Original Motion Picture Soundtrack" etc. vs library movie title, year ±1).
- Non-library movies: navigate to `/movie/tmdb:<id>` (or `/movie/imdb:tt<id>` for IMDb-only search hits — mapped via TMDB `/find`) → `MoviesService.findOrFetchByKey` writes a `source='bookmark'` stub row, then `MovieDetail` renders `PreviewActions` (no Play button; shows "View on TMDB" + Bookmark for later).

### Deploy
- **Cadence — batch pushes/deploys.** Commit piecemeal locally as work completes, but **push/deploy infrequently**: only on major changes, after ~3-4 accumulated changes, or when a coherent unit of work is done — not after every small edit (each deploy rebuilds + restarts prod). If unsure whether to push, **ask**. **Before pushing, check for other queued user requests and finish them first**, then run a single batched deploy covering everything.
- Canonical: `bash src/scripts/deploy-remote.sh`. Anything else (raw SSH + `bash deploy.sh`, ad-hoc `rm -rf dist && vite build && nssm restart` shortcuts) skips git-pull or external verification and has caused outages.
- Git remote uses SSH URL: `git@github.com:rw3iss/mu.git` (repo was renamed to `mu` but SSH URL still works)
- `pnpm logs` tails local server log; `pnpm logs:prod` tails production via SSH
