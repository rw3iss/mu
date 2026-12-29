# Mu

**A lightweight, self-hosted movie streaming and management platform.**

Stream your local movie collection to any device, fetch metadata and ratings automatically, watch together with friends, share your library with others, and manage everything from a single server you control.

## Screenshots

<table>
  <tr>
    <td width="33%"><a href=".github/screenshots/dashboard.png"><img src=".github/screenshots/dashboard.png" alt="Dashboard with persistent overlay player" /></a><br/><sub><b>Dashboard</b> — continue watching, trending, and the overlay player</sub></td>
    <td width="33%"><a href=".github/screenshots/movie-detail.png"><img src=".github/screenshots/movie-detail.png" alt="Movie detail page" /></a><br/><sub><b>Movie detail</b> — metadata, ratings, trailer, and cast</sub></td>
    <td width="33%"><a href=".github/screenshots/player-audio-effects.png"><img src=".github/screenshots/player-audio-effects.png" alt="Player with audio effects" /></a><br/><sub><b>Audio effects</b> — parametric EQ &amp; dynamic-range compressor</sub></td>
  </tr>
  <tr>
    <td width="33%"><a href=".github/screenshots/discover.png"><img src=".github/screenshots/discover.png" alt="Discover recommendations" /></a><br/><sub><b>Discover</b> — personalized recommendations from your taste profile</sub></td>
    <td width="33%"><a href=".github/screenshots/favorites.png"><img src=".github/screenshots/favorites.png" alt="Favorites" /></a><br/><sub><b>Favorites</b> — star cast, directors, and movies</sub></td>
    <td width="33%"><a href=".github/screenshots/settings.png"><img src=".github/screenshots/settings.png" alt="Settings" /></a><br/><sub><b>Settings</b> — playback, encoding, and watch tracking</sub></td>
  </tr>
</table>

---

## Features

### Library & Metadata
- **Library scanning** -- point at directories of movie files and Mu indexes them automatically with real-time file watching
- **Automatic metadata** -- posters, cast, ratings, genres, keywords, and content ratings from TMDB, OMDB/IMDb, and Rotten Tomatoes
- **Discovery** -- related movies, personalized recommendations, browse by person/genre/decade
- **Playlists** -- manual and smart playlists with filter rules (genre, year, rating, etc.)
- **Ratings** -- rate movies on a 0.0-10.0 scale, view aggregated scores from IMDb, Rotten Tomatoes, Metacritic
- **Library sharing** -- share your library with other Mu instances over the network

### Streaming & Transcoding
- **HLS adaptive streaming** -- FFmpeg transcoding with automatic format detection, or zero-overhead direct play for compatible formats
- **MP4 direct-play conversion** (default on) -- the preferred path. Files are converted once to a faststart H.264/AAC MP4 so they **direct-play natively** with no transcoding at watch time (this is also what makes the EQ/compressor work — HLS `blob:` MediaSource silences Web Audio). H.264 sources are losslessly remuxed; only non-H.264 video is re-encoded, and that's skipped when the result would be meaningfully larger than the source. Optionally replaces the original file (`convertOriginalFile`). New movies convert automatically (`autoConvertToMp4`); the existing library converts via *Settings → Admin → Convert and Clear Cache*.
- **Shrink oversized files** -- `Settings → Encoding → Shrink Files Above` re-encodes any file whose bitrate exceeds a ceiling (to AV1 via NVENC, or H.264 CRF), and only when the result is actually smaller. Off by default.
- **HEVC handling** -- browsers that can decode HEVC direct-play it as-is; others get an H.264 HLS cache. Optionally, HEVC can be re-encoded to **AV1** (browser-universal, ~HEVC-efficient) when a usable NVENC GPU is present.
- **Chunked transcoding** (optional, off by default) -- an alternative HLS mode that transcodes movies in independent chunks for fast startup and crash recovery. Enable with the `useChunkedTranscoding` encoding setting; the default single-pass pipeline is used otherwise.
- **Smart seek** (chunked mode) -- seeking to an untranscoded position reprioritizes encoding chunks so playback resumes quickly without wasting completed work
- **Resumable transcoding** -- interrupted transcodes resume automatically on server restart, prioritizing recently watched movies
- **Hardware acceleration** -- NVENC, QSV, VAAPI support with automatic software fallback when hardware encoding fails
- **Multiple quality levels** -- 480p through 4K, selectable per-stream, capped at source resolution
- **Pre-transcoding** -- movies are transcoded in the background ahead of playback for instant streaming
- **Cache validation** -- detects and repairs broken or incomplete transcode caches on startup
- **Graceful shutdown** -- running transcode jobs are cleanly interrupted and resumed on next start
- **Encoder health banner** -- if hardware encoding breaks (NVENC DLL init failure, missing capable device, etc.) a dismissable banner appears in the corner with a "Retry GPU" button; the warning re-fires on each new failure but never re-pesters after dismissal
- **Friendly job errors** -- FFmpeg failures are translated into plain-English explanations in the admin Jobs panel ("Source file appears corrupt — the Matroska/MKV header is missing or damaged", "Hardware encoder unavailable", etc.) instead of opaque exit codes
- **Path-safe input** -- file paths containing FFmpeg-reserved characters (square brackets in scene-release tags, etc.) are wrapped in the `file:` protocol so they don't get parsed as filter syntax

### Player
- **Persistent overlay player** -- video stays playing during navigation, with mini and full modes
- **Resume playback** -- pick up where you left off, persisted across refreshes and restarts
- **Subtitles** -- embedded and external subtitle support (SRT, VTT, ASS), online search via **OpenSubtitles and Subdl**, upload, appearance customization (font size, color, shadow, background, line spacing, timing offset, vertical position)
- **Manage Subtitles panel** -- downloads are written straight into the movie folder as sidecar files (so they survive rescans) and multiple same-language downloads coexist. Results you already have are badged **Downloaded** and sorted first; the filter box accepts comma-separated terms (a result must match all of them). Set a **default subtitle** per movie (auto-selected on play), see which track is currently playing, and delete individual tracks.
- **Parametric EQ** -- 10-band graphic EQ + amp slider, lazy Web Audio attach (zero overhead until enabled), saveable profiles
- **EQ Spectrum visualizer** -- real-time FFT analyser rendered behind the slider grid, log-spaced and aligned to band frequencies (toggle with the **Spectrum** pill)
- **Auto-EQ** -- sample the live audio for 1–10 seconds, compute the average energy at each band, and drive every slider to its flattening offset; a 0.1–1.0 **Factor** scales the strength of the correction (default 0.5 — full strength tends to over-correct)
- **Dynamic range compressor** -- threshold/ratio/knee/attack/release, parallel dry/wet mix, makeup gain, saveable profiles
- **Compressor curve visualizer** -- live transfer-curve display behind the parameter sliders showing 1:1 reference, knee region, threshold, the static curve, a moving live-signal dot, and a real-time gain-reduction meter
- **Auto-Compressor** -- measure peak / RMS / crest factor over a sample window and derive sensible threshold + ratio + makeup gain; the same **Factor** slider blends from "no compression" (neutral) to the computed values
- **Video effects** -- brightness, contrast, saturation, hue, sepia, grayscale, plus gamma, black level (SVG `<feComponentTransfer>`), unsharp-mask sharpen (SVG blur+composite), uniform crop (zoom past letterbox), and vertical scale (correct squished/stretched aspect)
- **Saveable effect profiles** -- name, save, load, clone, delete EQ / compressor / video presets independently, restored across refreshes
- **Skip controls** -- configurable skip forward/backward times
- **Keyboard shortcuts** -- full keyboard control for playback, seeking, volume, fullscreen

### Shared Sessions (watch party)
- **Watch together** -- start a shared session from the player's cog menu or a movie's options menu, then invite other members. Invitees get a flydown + a bell notification; accepting loads the movie and syncs them in.
- **Synced playback** -- play / pause / seek propagate to everyone, with a periodic position heartbeat and drift correction (soft playback-rate nudge, hard seek, or wait-for-all). The session admin can tune the pre-buffer and drift threshold.
- **Chat** -- a draggable, resizable, dockable chat window with an unread badge. History persists for the life of the session.
- **Voice** -- opt-in WebRTC voice (peer-to-peer mesh), with each mic passing through the same **EQ + compressor** engine used for playback, including visualizers and auto modes. Works over STUN for most networks; a self-hosted **coturn** TURN server (`pnpm coturn:setup`) covers symmetric-NAT peers.
- **Session settings** -- the admin controls whether members can drive playback, and whether chat and voice are enabled.
- Sessions that are abandoned (not explicitly ended) are auto-closed server-side, so an old party can't resurrect itself later.

### Social & Notifications
- **Comments** -- per-movie comments with replies, reactions, and timestamp chips that seek the player to that moment.
- **Notifications** -- a bell + dropdown in the header with toasts for new items: comment replies and reactions, shared-session invites, and admin announcements. Delivered live over WebSocket.
- **Soundtrack** -- a collapsible Soundtrack section on the movie page listing the released album tracklist, via MusicBrainz (keyless, cached). This is the album tracklist, not songs-per-scene.
- **Feedback** -- any user can submit feedback (with an optional screenshot); admins triage it in Settings → Feedback and can reply by email.

### Sharing & Uploads
- **Share links** -- generate a public link to a movie that plays at `/watch/<token>` without an account.
- **Direct uploads** -- drag and drop files *or folders* into the Library upload modal; the upload continues in a floating progress widget so you can keep browsing. Folder structure is recreated verbatim on the server, and files are streamed (never buffered), so multi-GB uploads are fine.
- **Federated search** -- one search box spanning your local library plus TMDB, OMDB, and Trakt, streamed in over SSE with cross-source dedupe. Movies you don't own open a read-only preview page (with cast, ratings, and trailer) that you can bookmark for later.

### Interface
- **Customizable appearance** -- theme (dark/light/auto), accent color, page/panel backgrounds, card spacing/radius/borders, font scaling (5 levels)
- **Responsive design** -- works on desktop, tablet, and mobile
- **PWA** -- installable on mobile devices
- **Processing indicators** -- movies being transcoded show status on cards and detail pages with real-time progress via WebSocket

### Favorites & People
- **Favorites** -- star any cast member, director, writer, or movie. One shared `<FavoriteButton>` (sizes mini/normal/large) appears next to movie titles, director names, and cast rows on both the Movie Details page and the playing-movie info flyout. Favorites are cached client-side as keyed Sets for O(1) `isFavorite()` checks.
- **Favorites page** -- search, sort (recent / name / role / year), filter by type (All / People / Movies / Actors / Directors / Writers), and toggle cards-vs-list view.
- **Person Details** -- click any cast row or director name to open a person page with profile photo, biography, birth/place facts, and known-for credits cross-referenced against your library. Backend fetches and caches from TMDB on demand (`/people/:key` where key is `tmdb:<id>` or `name:<slug>`).

### Members & Profiles
- **Social profiles** -- every user gets a profile page at **`/profile`** (their own, editable) and **`/profile/:username`** (a public read view). It's a dashboard of panels: identity + avatar, an editable blurb (≤500 chars), favorites (with movies/cast/directors filter toggles, earliest-added first), full recently-watched history with each movie's resume position, and a prominent **"Watching Now"** tout when the user has a live playback session.
- **Display name + avatar** -- each user can set a **display name** (shown everywhere in place of the login username, falling back to the username when unset) and upload an **avatar** by clicking their profile picture. Uploads are stored under `<dataDir>/uploads/avatars/` and served at `/uploads/*` — the general `UploadsService` pattern, reused for future chat/comment media. Profiles are **public by default**.
- **Self-registration** (off by default) -- admins can open sign-up in **Settings → Users**: *Allow new user registration*, plus *Require admin approval* (on by default) and *Require email verification*. When enabled, a **Register a new account** button appears on the login page leading to `/register` (username, email, name, password + confirmation; at least 8 characters with an uppercase letter, a lowercase letter, and a number). Username and email must be unique. New accounts are always created as **viewers**, and can't sign in until any required approval/verification is satisfied — pending accounts are badged in the admin Users list with an **Approve** action. *(Email verification needs a configured email provider; until then the verification link is written to the server log, and approving a user clears the email requirement.)*
- **Members directory** -- a **Members** sidebar item (under Favorites) and `/members` page list registered users with basic stats and links to each profile.
- **Visibility, two levels.** An admin **"Show Users Info"** system setting (Settings → Users) is the master switch that exposes Members + cross-user profiles to non-admins. Each user then controls their own **"Show Profile Info"** toggle (atop `/profile`, shown only when the system setting is on): when off, ordinary users get a 404 for that profile and it's hidden from the directory. **Admins always see every profile regardless of either setting.**
- **Backend** -- the `profile` module (`GET/PATCH /profile/me`, `POST /profile/me/avatar`, `GET /profile/:username`, `GET/PUT /profile/config`, `GET /members`) aggregates favorites, watch history, and live `stream_sessions`, and enforces the visibility rules. Columns: `users.display_name`, `users.description`, `users.profile_public` (default 1). Avatar files go through the `uploads` module (`UploadsService`).

### Music (optional)
Off by default. Turn it on during install, on the Setup page, or in **Settings → Music** (`MU_FEATURE_MUSIC=1` sets the default).
- **Movies | Music mode** -- a header toggle switches the whole app (sidebar, search, home, playlists, favorites, history) between movies and music. Hidden when only one feature is on; turning Movies off gives a music-only server.
- **Library** -- separate **music folders** (Settings → Music). Tags are read with `music-metadata` (album artist, featured artists, compilations, multi-disc, MusicBrainz ids); files without tags fall back to `Artist/Album (Year)/01 - Title` paths. Album art comes from embedded tags, `cover.jpg`/`folder.jpg`, then the Cover Art Archive.
- **Pages** -- Music home (recently added, continue listening, most played, favorites), Library (artists / albums / tracks / genres with filters), and artist, album and track pages with ratings, comments, favorites and playlists.
- **Player** -- the same persistent player with an audio layout: a **waveform seek bar**, queue, shuffle/repeat, gapless playback, ReplayGain, synced lyrics, lock-screen controls, and the existing EQ/compressor.
- **Original quality** -- streams are progressive HTTP (no HLS). FLAC plays as FLAC when the browser can decode it. Formats no browser plays (AIFF, ALAC, WMA, APE, WavPack, DSD, …) get one cached **lossy AAC** copy at the *Transcode Unplayable Formats To* quality (default High, 192 kbps ≈ 1.4 MB/min); FLAC transcodes are **off by default** and only offered when *Allow FLAC (Lossless) Transcoding* is on in Settings → Music. **Max** is the top lossy option — AAC 320 kbps (libfdk_aac when ffmpeg has it) or MP3 V0 VBR. High/Normal/Low (192/128/96 kbps by default) make cached Opus (or AAC) copies; lossy copies are capped at 48 kHz (44.1k family kept). **Hi-res rule:** with FLAC allowed, hi-res files browsers can't play (>48 kHz, >16-bit, DSD) stay FLAC at their native rate (DSD → 176.4/352.8 kHz); hi-res FLAC on *Original* streams untouched (e.g. 24-bit/384 kHz). Quality pickers show format, bitrate and MB/min; the player's track info shows what is actually streamed (bit depth · sample rate · bitrate) and the browser's output rate. The transcode cache is size-capped (LRU).
- **Metadata & lyrics** -- MusicBrainz album/artist matching (1 request/second), artist bios, LRCLIB lyrics (synced when available). Lyrics can be edited by contributors.
- **Search & Discover** -- the header search streams library + MusicBrainz results (Last.fm / Discogs when keys are set); non-library hits open MusicBrainz preview pages (`/album/mb:…`, `/artist/mb:…`). **Discover** recommends artists, albums and tracks from seeds (genre/era/artist match + ListenBrainz similar artists), and soundtrack albums link back to their film.
- **Upload** -- contributors and admins can upload tracks, album/artist folders or a `.zip` from the Music pages. Loose tracks are filed as `Artist/Album/` from their tags; zips are checked (no path escapes, entry and size limits, audio/art/`.cue`/`.lrc` only). Only the uploaded files are imported.
- **Offline** -- Download a track, album or playlist to listen without a connection. Files are kept in the browser (service worker cache) with a per-device size limit (yours, capped by the admin), least-recently-played removal, and a Keep pin. Manage them in Settings → Playback → Offline Music. Admins control who may download and at what quality in Settings → Music.
- **Admin** -- music quick actions on the Admin page (scan, refresh metadata, fetch art, fetch lyrics, re-encode unplayable, clear cache), and music job types with their own concurrency limit.
- **Public sharing** -- *Share link…* on any track or album menu, *Share* on music playlists (yours or public) and on the player's Up Next list (snapshots the current queue). Anyone with the `/listen/<token>` link can play it in the Mu player with no account; album/playlist links stay live, queue links are a snapshot. Links follow the movie share expiry (`share.tokenExpiryDays`, default 30) and can be revoked from the share dialog. A link only ever reaches the tracks, files, waveforms and covers it shares.
- **API** -- everything is under `/api/v1/music/*` and returns 404 while Music is off. See `docs/music-support-plan.md` for the design.

### Security
- **Only media is picked up.** Scans and the folder watcher only read allowlisted video/audio extensions; uploads reject everything else (zips are filtered entry by entry and guarded against path traversal). No file is ever executed — media is only read by ffmpeg/ffprobe and the tag parser.
- **ffmpeg can't be turned against the server.** Every ffmpeg/ffprobe input runs with `-protocol_whitelist file,pipe`, so a crafted file (e.g. an HLS/concat playlist disguised as a video) can't make ffmpeg fetch URLs or read other files. Paths are always passed as arguments, never through a shell.
- **Sandboxed service.** `pnpm service install` (or `pnpm service harden`) adds a systemd drop-in: no privilege gain (NoNewPrivileges, no setuid), private `/tmp`, read-only kernel tunables/cgroups, native syscalls only. Devices are left alone so NVENC keeps working.
- **Keep ffmpeg updated** (Fedora: RPM Fusion via `dnf upgrade`) — decoder bugs are the realistic risk with untrusted media. A virus scanner adds little for media files; consider ClamAV only for uploads from people you don't trust.

### API & Third-party Apps
- **Scoped API tokens** -- members make personal tokens (`mu_pat_…`) in Settings → Developer, limited to scopes (`library:read`, `stream`, `user:read`, `user:write`, `media:write`, `admin`) and never more than their role.
- **Registered apps + device pairing** -- admins register official/shared apps; members connect them on a TV by entering a code at `/link` (OAuth device-flow style). Connected apps can be revoked per member or per app.
- **Header-less playback** -- stream starts made with a token return short-lived, movie-scoped media URLs (HLS segments included), so Roku/TV players need no custom headers.
- **In-app docs** -- `/help/developers` (guide) and `/help/api` (reference), also served as Markdown/HTML at `/api/v1/help/:slug?format=md|html`.
- Password login still works as a fallback (full role rights); login, registration and pairing are rate-limited.

### Administration
- **Admin dashboard** -- server stats, user management, media sources, log viewer, cache management
- **Bulk movie operations** -- multi-select cards (Edit toggle in Library and Search), bulk re-scan, refresh metadata, clear metadata, hide/unhide, mark watched/unwatched, remove from library, delete from disk; per-movie failures are isolated so one bad row doesn't kill the batch
- **Job history with friendly errors** -- the Admin → Jobs panel surfaces translated FFmpeg failure reasons (corrupt source, missing input, GPU unavailable, etc.) and offers a "Delete All" with confirm to clear history
- **Plugin system** -- extensible architecture with API endpoint registration, client-side UI slots, settings management, and scaffolding tools

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Backend** | Node.js, NestJS 11 + Fastify, TypeScript |
| **Database** | SQLite via Drizzle ORM (zero-config) |
| **Frontend** | Preact + Signals, Vite, SASS modules |
| **Streaming** | FFmpeg, HLS via hls.js, MP4 direct play |
| **Realtime** | WebSocket (sync, chat, notifications), WebRTC mesh (voice) |
| **Audio** | Web Audio API (EQ, compressor, parallel compression) |
| **Monorepo** | Turborepo + pnpm workspaces |
| **Linting** | Biome (tabs, single quotes, trailing commas) |

---

## Requirements

- **Node.js** 20+
- **pnpm** 9+
- **FFmpeg** 5+ (for transcoding and media probing)
- **OS**: Linux, macOS, or Windows

### FFmpeg on Windows

Windows installations via WinGet (`winget install Gyan.FFmpeg`) create symlinks that can have permission issues when called from Node.js. The install script handles this automatically, but if transcoding fails with "Cannot find ffmpeg", copy the binaries manually:

```powershell
# Copy FFmpeg binaries to C:\ffmpeg
$src = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages" -Recurse -Filter "ffmpeg.exe" |
  Where-Object { $_.DirectoryName -match 'bin$' } | Select-Object -First 1
Copy-Item "$($src.DirectoryName)\*.exe" "C:\ffmpeg\" -Force

# Add to system PATH permanently
[Environment]::SetEnvironmentVariable("PATH", "C:\ffmpeg;" + [Environment]::GetEnvironmentVariable("PATH", "Machine"), "Machine")
```

The server auto-detects FFmpeg at `C:/ffmpeg/ffmpeg.exe` on Windows. Restart after updating the PATH.

---

## Installation

### One-line install

| OS | Command |
|---|---|
| **Linux** (Fedora, Ubuntu, Debian, Arch, Alpine, openSUSE) | `curl -fsSL https://raw.githubusercontent.com/rw3iss/mu/main/install.sh \| bash` |
| **macOS** (Intel / Apple Silicon) | `curl -fsSL https://raw.githubusercontent.com/rw3iss/mu/main/install.sh \| bash` |
| **Windows 10 / 11** (PowerShell) | `iwr -useb https://raw.githubusercontent.com/rw3iss/mu/main/install.ps1 \| iex` |
| **Docker** | `docker compose -f docker/docker-compose.yml up -d` |

The installer is interactive — it asks for your data directory, initial movies folder, port, max concurrent jobs, and whether to set up a system service. It auto-installs Node 20+, pnpm, FFmpeg, and build tools as needed. After install it prints the URL to open and (on Linux/macOS) shows the LAN IP + port-forwarding instructions for opening Mu to the wider internet.

<details>
<summary><strong>Reinstall / update in place</strong></summary>

```bash
# Linux / macOS
curl -fsSL https://raw.githubusercontent.com/rw3iss/mu/main/install.sh | bash -s -- --reinstall

# Windows
iwr -useb https://raw.githubusercontent.com/rw3iss/mu/main/install.ps1 -OutFile $env:TEMP\mu-install.ps1
& $env:TEMP\mu-install.ps1 -Reinstall
```

Pulls the latest source, re-installs dependencies, rebuilds, applies any new migrations, and restarts the service if one is installed. Your config, database, and cache are preserved.
</details>

<details>
<summary><strong>Uninstall</strong></summary>

```bash
# Linux / macOS
curl -fsSL https://raw.githubusercontent.com/rw3iss/mu/main/install.sh | bash -s -- --uninstall

# Windows
iwr -useb https://raw.githubusercontent.com/rw3iss/mu/main/install.ps1 -OutFile $env:TEMP\mu-install.ps1
& $env:TEMP\mu-install.ps1 -Uninstall
```

Stops + removes the service, then asks per-item whether to keep the database, cache, and install directory. Preserved data is moved to `~/mu-preserved-<timestamp>/` so nothing is lost by accident.
</details>

<details>
<summary><strong>Non-interactive install (CI / scripted)</strong></summary>

```bash
# Linux / macOS — accept all defaults
curl -fsSL https://raw.githubusercontent.com/rw3iss/mu/main/install.sh | bash -s -- --yes

# Custom install dir + branch
curl -fsSL https://raw.githubusercontent.com/rw3iss/mu/main/install.sh | bash -s -- \
  --yes --dir /opt/mu --branch main

# Windows
iwr -useb https://raw.githubusercontent.com/rw3iss/mu/main/install.ps1 -OutFile $env:TEMP\mu-install.ps1
& $env:TEMP\mu-install.ps1 -Yes -InstallDir C:\mu
```
</details>

<details>
<summary><strong>Manual install (git clone)</strong></summary>

If you'd rather drive the steps yourself:

```bash
git clone https://github.com/rw3iss/mu.git
cd mu/src
pnpm install
pnpm build
pnpm db:migrate
pnpm start
```

You'll need **Node 20+**, **pnpm 9+**, and **FFmpeg** on PATH (Windows: `C:\ffmpeg\ffmpeg.exe` works too).

The server listens on port **4000** by default. Open `http://localhost:4000` and create your admin account.
</details>

<details>
<summary><strong>What the installer does</strong></summary>

1. **Detects your OS and package manager** (dnf / apt / pacman / apk / zypper on Linux, brew on macOS, winget on Windows). Installs Homebrew if it's missing on macOS.
2. **Installs prerequisites**: git, Node 20+ (via NodeSource on Debian/Ubuntu so the default repo's old version isn't used), pnpm (via corepack), FFmpeg, and a C++ toolchain (`better-sqlite3` needs one).
3. **Asks for** install directory, data directory, initial media folder, HTTP port, max concurrent jobs, whether to set up a service (systemd / launchd / nssm), and whether to start immediately.
4. **Clones** the repo to your install dir (or pulls latest if `--reinstall`).
5. **Builds** the workspace (`pnpm install` + `pnpm build`).
6. **Writes** `data/config/config.yml` with generated JWT + cookie secrets and your answers. If a config already exists, it's preserved untouched.
7. **Applies the database schema** via the inline migration script.
8. **Installs the service** if you asked — `systemd` unit on Linux, `launchd` agent on macOS, `nssm` service on Windows.
9. **Starts the server** and prints: the localhost URL, the LAN URL, useful commands, and how to port-forward your router for outside-LAN access.
</details>

---

## Configuration

**You almost certainly don't need this section.** Mu is designed to be configured through the web UI after install — open `http://localhost:4000`, create your admin account, and head to **Settings**. From there you can:

- Add a media folder and scan it (Settings → Library).
- Paste TMDB / OMDB / OpenSubtitles / Trakt / Anthropic API keys (Settings → Connections — keys are stored encrypted in the database, never on disk).
- Tune the player, transcoder, scanning behavior, job concurrency, recommendation matching, and access controls.
- Add or remove users and roles (Settings → Users).

The installer auto-generates the only two required values (the JWT and cookie secrets) on first start, so a fresh install boots with zero manual config. **Everything below is for advanced or scripted setups** — running headless, baking config into containers, or overriding values before the UI is reachable.

<details>
<summary><strong>Show advanced configuration (config file + env vars)</strong></summary>

Mu resolves settings in this priority order: **environment variables → `data/config/config.yml` → Settings UI values stored in the database**. The UI is the source of truth for anything a human would normally change — file and env-var configuration is mainly useful for bootstrap and immutable infrastructure.

### Config File

Located at `data/config/config.yml`. Auto-generated with random secrets on first start. Key sections:

```yaml
server:
  host: "0.0.0.0"
  port: 4000
  logLevel: info

auth:
  jwtSecret: "..."              # auto-generated
  cookieSecret: "..."           # auto-generated
  # New-user self-registration is NOT configured here — it's an admin
  # setting (Settings -> Users -> "Allow new user registration"), off by default.

transcoding:
  hwAccel: none                 # none | vaapi | nvenc | qsv | videotoolbox

thirdParty:
  tmdb:
    apiKey: ""                  # recommended - movie metadata, posters, cast
  omdb:
    apiKey: ""                  # recommended - IMDb, RT, Metacritic ratings
  opensubtitles:
    apiKey: ""                  # optional - online subtitle search

jobs:
  backend: in-memory            # in-memory | bullmq
  # BullMQ-only (ignored for in-memory backend):
  redis:
    url: redis://localhost:6379
  bullmq:
    queueName: mu-jobs
    concurrency: 2

cache:
  dir: ""                       # cache root — point at a fast SSD/NVMe (see below)
  hot:
    enabled: false              # NVMe "hot" cache: stage played movies off the HDD
    maxGb: 300                  # size cap before LRU eviction
    slowDrives: []              # e.g. ["D:"] — only stage sources on these drives
    watchedTtlHours: 24         # evict a fully-watched movie this long after last play
    unwatchedTtlHours: 48       # evict a partially-watched movie this long after staging
    idleTtlHours: 168           # hard cap: evict anything untouched this long (7d)

email:                          # optional - feedback notifications + signup verification
  enabled: false
  provider: brevo               # brevo | resend
  brevoApiKey: ""               # (or resendApiKey) - runtime secret, never commit
  fromAddress: ""
  fromName: Mu
  replyTo: ""
  adminEmail: ""                # recipient for admin notifications
  siteUrl: ""                   # public URL, used to build links in emails

turn:                           # optional - TURN relay for shared-session voice
  enabled: false                # see `pnpm coturn:setup`
  publicHost: ""
  secret: ""                    # coTURN static-auth-secret - runtime secret
  realm: ""
  relayPortRange: 49160-49200
```

**Required:** `auth.jwtSecret` and `auth.cookieSecret` are the only required settings -- both are auto-generated on first run.

**Recommended:** TMDB and OMDB API keys enable automatic metadata fetching. Get free keys at [themoviedb.org](https://www.themoviedb.org/settings/api) and [omdbapi.com](https://www.omdbapi.com/apikey.aspx).

### Environment Variables

Override config values with `MU_` prefixed env vars, using double underscores for nested keys:

| Variable | Default | Description |
|----------|---------|-------------|
| `MU_SERVER__PORT` | `4000` | Server port |
| `MU_DATA_DIR` | `./data` | Data directory path |
| `MU_LOGS_DIR` | `<dataDir>/logs` | Log directory |
| `MU_CACHE_DIR` | `<dataDir>/cache` | Cache root — anchors streams, images, sprites, subtitles, hot cache |
| `MU_FEATURE_MOVIES` | `1` | Default for the Movies feature (`0` disables). The `features` app setting (Setup page / `PUT /api/v1/features`) wins once saved |
| `MU_FEATURE_MUSIC` | `0` | Default for the Music feature (`1` enables). Same DB-wins rule |
| `MU_CACHE__STREAMDIR` | `<cacheRoot>/streams` | Transcode cache directory (overrides the streams subdir only) |
| `MU_JOBS__BACKEND` | `in-memory` | Job queue: `in-memory` (default) or `bullmq` (Redis) |
| `MU_JOBS__REDIS__URL` | `redis://localhost:6379` | Redis URL (BullMQ only) |
| `MU_JOBS__BULLMQ__CONCURRENCY` | `2` | Worker concurrency |
| `MU_AUTH_API_TOKEN` | -- | Token for unattended internal access to `/admin/logs/*` (empty disables it) |
| `MU_EMAIL_ENABLED` | `false` | Enable outbound email |
| `MU_EMAIL_PROVIDER` | `brevo` | `brevo` or `resend` |
| `MU_EMAIL_BREVO_API_KEY` / `MU_EMAIL_RESEND_API_KEY` | -- | Provider API key |
| `MU_EMAIL_FROM_ADDRESS` / `MU_EMAIL_FROM_NAME` | -- | Sender identity |
| `MU_EMAIL_ADMIN_EMAIL` | -- | Recipient for admin notifications (feedback) |
| `MU_SHUTDOWN_GRACE_MS` | `5000` | Force-exit window after SIGTERM |

> **Note on camelCase keys.** The env parser lowercases every path segment, so
> `MU_X__Y` only reaches a config key that is *already lowercase*. camelCase keys
> (`server.logLevel`, `transcoding.hwAccel`, `thirdParty.tmdb.apiKey`,
> `jobs.bullmq.queueName`, …) are **not** reachable this way — set those in
> `config.yml`, or use the explicitly-supported variables listed above (which are
> special-cased in the loader). API keys are best set in **Settings → Connections**,
> where they're stored encrypted in the database.

### Caching & Storage Tiers

If your media lives on a spinning HDD, put the cache on a fast SSD/NVMe. A single setting moves **all** caches (HLS segments, images, sprites, subtitles, and the hot cache) onto the fast drive:

```yaml
cache:
  dir: "/mnt/nvme/mu-cache"     # or e.g. "B:\\mu-cache" on Windows
```

…or `MU_CACHE_DIR=/mnt/nvme/mu-cache`. Everything anchors under that root; the HDD is then touched only for the original source files.

**NVMe hot cache (`cache.hot`).** A spinning disk serves one stream fine but thrashes under concurrent reads (two viewers + a conversion = seek storms → buffering). With the hot cache enabled, the first time a movie is direct-played its source file is sequentially copied to the fast drive, and that copy serves all subsequent reads — so concurrent streams and background conversions stop fighting over the HDD heads. It's bounded by `maxGb` (LRU eviction) plus age rules: a fully-watched title is dropped `watchedTtlHours` after its last play, a partially-watched one after `unwatchedTtlHours`, and anything idle past `idleTtlHours` is purged. Set `slowDrives` (e.g. `["D:"]`) so only HDD-sourced files are staged — files already on a fast drive are served in place.

```yaml
cache:
  dir: "/mnt/nvme/mu-cache"
  hot:
    enabled: true
    maxGb: 300
    slowDrives: ["D:"]          # only stage from the media HDD
```

**Scheduled conversion window.** The library-wide MP4/AV1 conversion sweep (Settings → Admin → *Convert and Clear Cache*, or `autoConvertToMp4`) is disk-heavy. Rather than run it 24/7, confine it to an off-peak window in **Settings → Encoding → Scheduled Conversion Window**: pick a start time and a duration (hours). Conversions are enqueued when the window opens and any still-pending/running are cancelled when it closes, leaving the disk free for viewers the rest of the day.

### Job Backends

Mu's job runner (scan, metadata, transcode, embedding, ...) is pluggable via `jobs.backend`:

| Backend | Pros | Cons | When to use |
|---|---|---|---|
| **`in-memory`** (default) | Zero deps, single binary, simple ops | Jobs lost on restart; single worker; no horizontal scaling | Standard self-hosted single-server install |
| **`bullmq`** | Redis-persisted; survives restarts; multiple worker processes / machines; native delayed retries | Requires Redis; extra infra to operate | Multi-instance setups, heavy rate-limited workloads, anywhere you need durable / distributed queueing |

Switching backends is non-destructive — the same `JobManagerService` interface is used everywhere, so handlers (scan, metadata, etc.) work identically across both. State is *not* migrated between backends though; in-flight jobs are lost when you flip.

**BullMQ is opt-in and is NOT installed by default.** A normal install pulls no Redis client at all — `bullmq` is declared as an *optional peer dependency*, so `pnpm install` skips it (and its ~170 transitive packages). Enabling it is two steps:

```bash
# 1. install the optional package (in packages/server)
cd packages/server && pnpm add bullmq

# 2. point Mu at Redis (config.yml)
```
```yaml
jobs:
  backend: bullmq
  redis:
    url: redis://localhost:6379
```

You also need a running Redis server (`redis-server`, or the `redis` service from `docker/docker-compose.yml`). If you set `backend: bullmq` without installing the package, startup fails with an explicit message telling you to run `pnpm add bullmq` or switch back to `in-memory`.

> **Most self-hosted installs should stay on `in-memory`.** BullMQ exists for horizontal scaling across machines. On a single box the jobs are FFmpeg work bound by that box's disk and GPU, so extra workers just contend for the same hardware — and the in-memory provider's two-tier I/O throttle (`encoding.maxConcurrentIoJobs`, which keeps sprite/transcode work from starving playback on an HDD) does **not** apply to BullMQ, which uses its own per-queue concurrency.

### IMDB Datasets (offline ratings)

IMDB publishes free daily TSV bulk dumps at `datasets.imdbws.com`. Mu can sync the **ratings** table (`title.ratings.tsv.gz`, ~25 MB unpacked, ~1.4M titles) into a local SQLite table and serve all IMDB rating lookups from disk — no OMDB quota, no API latency, daily-fresh.

**What's pulled today:**

| Dataset | Size | What it powers |
|---|---|---|
| `title.ratings` | ~25 MB / 1.4M rows | IMDB rating + vote count per title (read-through cache in front of OMDB) |

**Enabling:**

- Answered "yes" to the *Enable IMDB datasets nightly sync* prompt during install → already on. The first sync runs in the background within a minute of boot; subsequent syncs run once every 24h.
- Toggling at runtime: *Settings → Matching → IMDB datasets (offline ratings) → Enable IMDB datasets sync*. The toggle writes `imdb.datasets.enabled` in the settings store, which the orchestrator picks up live (no restart).
- Manual *Sync now* button in the same panel for an out-of-band refresh.

**Storage & cost:** ~25 MB on disk for the ratings table + index. Sync downloads the gzipped TSV (~5 MB on the wire), streams it through `gunzip`, and upserts via a single transaction so a mid-sync crash leaves the previous data intact. Full sync of 1.4M rows takes ~5–10 minutes on a typical home connection — predominantly network time. Subsequent syncs are the same size since IMDB ships full daily snapshots (no delta format).

**How the read-through works:** `OmdbProvider.getByImdbId` checks the local table first. If it hits, the rating + vote count come from there (daily-fresh) and OMDB is still called for the rich fields (plot, Rotten Tomatoes, Metacritic, etc.). When OMDB is unconfigured or rate-limited, the local table serves the rating alone so movies aren't blocked from getting *something*. A new `getRatingByImdbId` fast-path is also available for callers that only need the rating.

**Future expansion** (not in this release): `title.basics`, `title.principals`, and `name.basics` for fully-local cast/crew lookups and bulk title search without TMDB. The `DatasetSync` interface and orchestrator are pluralised so each new dataset slots in without restructuring scheduling, status, or HTTP surfaces.

### Embeddings & Semantic Similarity

Mu computes a 384-dimensional plot embedding for every movie in your library and uses it for the `embedding` strategy in Discover (semantic "movies that feel like this one" matching, beyond shared cast/genres).

**Model:** `Xenova/all-MiniLM-L6-v2`, served locally via `@huggingface/transformers` (ONNX runtime). ~80 MB model file, downloaded on first use to `<dataDir>/models/`. No API key, no network calls after the first download — runs on CPU.

**Storage:** vectors live in `movie_embeddings` (one row per movie+model, Float32 BLOB). For libraries up to ~50K movies the in-process KNN scan finishes in ~50 ms per query. A `sqlite-vec` migration path is open if you outgrow that.

**Triggering:** the `EmbeddingListenerService` subscribes to `LIBRARY_MOVIE_ADDED` / `LIBRARY_MOVIE_UPDATED` and embeds in the background (single-flight per movie, skipped if the overview text hasn't changed). Disable globally via *Settings → Matching → Auto-enrichment → Plot embeddings* if your hardware is constrained.

**Cost profile:** ~100 ms per embed on a modern CPU; ~100 MB total disk for the model + ~200 MB for vectors across a 50K-movie library. No paid API spend.

**Weighting:** the embedding strategy is one of four blended in the composite scorer. Tune its share in *Settings → Matching → Strategy weights → Plot embedding*. Setting the slider to 0 disables it.

### Standalone Workers (BullMQ only)

With BullMQ active (see the opt-in steps above — `pnpm add bullmq` + `jobs.backend: bullmq`), you can run additional worker processes that pull jobs off the same queue — useful for CPU-heavy work (transcoding, embeddings) or to keep the HTTP server responsive under load.

```bash
# from src/
cd packages/server
pnpm worker:prod         # runs dist/worker.js — no HTTP, just pulls jobs
```

Or via Docker:

```bash
# in docker-compose.yml, uncomment the redis + mu-worker services, then:
docker compose --profile workers up

# scale workers horizontally
docker compose --profile workers up --scale mu-worker=3
```

Workers boot the same NestJS DI graph as the main server, so handlers and configuration stay in lockstep. Just run them against the same Redis + database.

</details>

---

## Development

### Getting Started

```bash
git clone https://github.com/rw3iss/mu.git
cd mu/src

# One command: checks prerequisites, installs deps, builds, applies the DB
# schema, then optionally installs Mu as a system service. Safe to re-run.
pnpm setup

# ...or, for day-to-day development by hand:
pnpm install
pnpm dev          # server + client with hot reload
```

The dev server runs at `http://localhost:4000`.

Before first run, set your storage locations in `src/.env` (copied from
`.env.example`) — at minimum `MU_DATA_DIR` (database, config, thumbnails) and
optionally `MU_CACHE_DIR` (transcode/image/hot caches). See
[Configuration](#configuration).

### Commands

```bash
# Build & run
pnpm build                    # build all packages
pnpm start                    # start production server
pnpm dev                      # dev mode with hot reload
pnpm dev:server               # server only
pnpm dev:client               # client only

# Database
pnpm db:migrate               # apply schema changes
pnpm db:studio                # open Drizzle Studio (DB browser)
pnpm db:seed                  # seed initial data
pnpm db:reset                 # clear database

# Code quality
pnpm check                    # lint + format (Biome)
pnpm lint:fix                 # fix lint issues
pnpm format                   # format code

# Server settings (read/write settings outside the running server)
pnpm settings                 # list all settings
pnpm settings get <key>       # get a setting value
pnpm settings set <key> <val> # set a setting
pnpm settings delete <key>    # delete a setting

# First-time setup
pnpm setup                    # prereqs -> install -> build -> migrate -> (offer service)

# Service management (Linux / systemd user service) — see "Running Mu as a service" below
pnpm service install          # install + enable + start (boot-start via linger); no sudo
pnpm service harden           # (re)write the sandbox drop-in + restart (existing installs)
pnpm service status           # service state + port + health
pnpm service start            # (also: stop | restart)
pnpm service enable           # (also: disable) — start-on-boot on/off
pnpm service logs             # follow the journal (journalctl --user -u mu-server)
pnpm service uninstall        # remove the service ONLY (keeps app + data)

# Server management
pnpm deploy                   # push + remote build + restart + verify (see Manual deploy)
pnpm status                   # show server mode, health, uptime
pnpm logs                     # tail local server log
pnpm logs:prod                # tail production server log via SSH
pnpm fix:ffmpeg               # kill orphaned FFmpeg, clear flags, restart
pnpm setup:service            # cross-platform autostart (NSSM/systemd/launchd)
pnpm update                   # fetch latest release, migrate, restart
pnpm uninstall                # remove services AND app (full uninstall)

# Plugins
pnpm coturn:setup             # install/configure coTURN for shared-session voice
pnpm cache:clean              # prune orphaned cache entries
pnpm test                     # run the test suite

pnpm plugin:generate <id>     # scaffold a new plugin
pnpm plugin:generate-client-api <id>  # generate client API from plugin schema

# Deploy (from src/)
bash deploy.sh                # git pull, install, build, restart
bash restart.sh               # stop + start (no rebuild)
bash stop.sh                  # stop the running server
```

### Project Structure

```
mu/
  src/
  ├── packages/
  │   ├── server/        # NestJS + Fastify backend
  │   ├── client/        # Preact frontend (PWA)
  │   └── shared/        # Shared types and utilities
  ├── plugins/           # Plugin directory (server + client code per plugin)
  ├── scripts/           # Install, deploy, log, and utility scripts
  ├── docker/            # Dockerfile + docker-compose
  └── data/              # Runtime data (gitignored)
      ├── config/        #   config.yml
      ├── db/            #   SQLite database
      ├── cache/         #   transcode, image, sprite, subtitle + hot cache
      ├── thumbnails/    #   generated poster/backdrop thumbnails
      ├── uploads/       #   user uploads (avatars, feedback attachments)
      ├── models/        #   local embedding model (downloaded on demand)
      └── logs/          #   server logs
```

> The runtime `data/` directory lives at the **repo root** (`<repoRoot>/data`), not under `src/` — paths in `.env` / `config.yml` anchor to the project root so the DB is the same file whichever directory you start the server from.


# How-To Extended:

### Server settings CLI

Manage server settings from the command line without the web UI:

```bash
# List all settings
pnpm settings

# View encoding settings
pnpm settings get encoding

# Enable NVENC hardware acceleration
pnpm settings set encoding '{"hwAccel":"nvenc","preset":"veryfast","quality":"1080p","rateControl":"crf","crf":23,"maxConcurrentJobs":2}'

# Switch to software encoding
pnpm settings set encoding '{"hwAccel":"none","preset":"veryfast","quality":"1080p","rateControl":"crf","crf":23,"maxConcurrentJobs":2}'

# Clear the hwAccelBroken flag (after fixing GPU issues)
pnpm settings delete hwAccelBroken

# Enable/disable background pre-transcoding
pnpm settings set library '{"persistTranscodes":true,"autoScanEnabled":true,"scanIntervalHours":6}'

# View all settings as a table
pnpm settings
```

There is also a browser console utility. Open the browser console (F12) and type `mu.help` for available commands.

### Custom Cache Directory

Transcoded streams are stored in `data/cache/streams/` by default. To use a different location (e.g. a larger drive):

**Option 1: Config file** — add to `data/config/config.yml`:
```yaml
cache:
  streamDir: /path/to/custom/cache/streams
```

**Option 2: Environment variable:**
```bash
MU_CACHE__STREAMDIR=/path/to/custom/cache/streams
```

**Moving an existing cache:**
1. Copy `data/cache/streams/` to the new location
2. Set the new path via config file or env var (above)
3. Restart the server

### GPU Encoding on Windows (NVENC)

> Applies to **Windows installs only**. On Linux the systemd *user* service (above) already runs in your own session, so the GPU is available with no extra steps.

Windows services run in **Session 0**, which has no GPU access. If Mu is running as an NSSM service with the default `SYSTEM` account, NVENC hardware encoding will fail and fall back to software (libx264).

To enable NVENC, configure the service to run as your user account:

```bash
# Set service to run as your user (enables GPU access)
nssm set mu-server ObjectName "DOMAIN\Username" "password"
nssm restart mu-server
```

Or re-run the service setup script, which will detect your GPU and offer this automatically:

```bash
pnpm setup:service
```

**Note:** The service account needs "Log on as a service" rights, which NSSM grants automatically. On Linux, systemd services already run as the installing user with full GPU access.

### Running Mu as a service (Linux / systemd)

`pnpm service <command>` manages Mu as a **systemd _user_ service** (`mu-server.service` under `~/.config/systemd/user/`). Run from `src/`:

| Command | What it does |
|---|---|
| `pnpm service install` | Write the unit, `enable --now` (start now **and** on boot), enable linger |
| `pnpm service status` | Service state, port 4000, and a health check |
| `pnpm service start` / `stop` / `restart` | Control the running service |
| `pnpm service enable` / `disable` | Toggle start-on-boot |
| `pnpm service logs` | Follow the journal (`journalctl --user -u mu-server -f`) |
| `pnpm service uninstall` | Remove the unit **only** — app, database, and data dir are left intact |

> **Why a _user_ service, not a system one?** When the app lives under your home directory (e.g. `~/Sites/mu`), SELinux (Enforcing on Fedora) forbids a **system** service — which runs in the `init_t` domain — from executing the nvm `node` binary or reading files labeled `user_home_t` (you get `status=203/EXEC` and AVC denials, even as `root` — SELinux gates on the domain, not the Unix user). A **user** service runs in your unconfined user context, so it works in place with no relabeling and no `sudo` for management. `pnpm service install` enables **linger** (`loginctl enable-linger`) so it still starts at boot without an interactive login. (To run a true system service instead, put the install + data outside `/home`, e.g. `/opt/mu` + `/var/lib/mu`.)

Run `pnpm build` (or `pnpm setup`) first — the service runs the **built** server. The generated unit:

- runs as **you** (user service), so the nvm `node` and GPU/NVENC access work;
- loads `src/.env` (`MU_DATA_DIR`, `MU_CACHE_DIR`, …) via `EnvironmentFile`;
- declares `RequiresMountsFor` on the data and cache directories, so at boot it **waits for removable/USB drives to mount** instead of silently creating a cache folder that shadows the unmounted mount point;
- logs to the **systemd journal** — view with `pnpm service logs` or `journalctl --user -u mu-server -f` (we don't write a log file under `/home`, which SELinux would block for `StandardOutput`);
- restarts on failure.

Re-running `pnpm service install` safely rewrites the unit — do this after moving the data dir, upgrading node, or changing `.env`. No `sudo` needed except a one-time linger enable. (`pnpm status` / `pnpm logs` target the legacy file-based / Windows run modes; for the systemd user service use `pnpm service status` / `pnpm service logs`.)

> **Cross-platform alternative:** `pnpm setup:service` installs the autostart service on **Windows (NSSM)**, **macOS (launchd)**, or **Linux (systemd)**. On Linux, prefer `pnpm service` for everyday management. To tear down the *entire* installation (not just the service), use `pnpm uninstall`.

### Exposing Mu on a domain (nginx + HTTPS)

`pnpm nginx:setup` creates an nginx reverse-proxy site for a domain, optionally obtaining a Let's Encrypt certificate. Interactive, or fully driven by flags:

```bash
# Interactive (prompts for domain, port, client dir, Let's Encrypt)
pnpm nginx:setup

# Non-interactive
pnpm nginx:setup -- --domain mu.example.com --port 4000 --letsencrypt --email you@example.com --yes
```

| Flag | Meaning |
|---|---|
| `--domain <fqdn>` | The domain to serve (e.g. `mu.example.com`) |
| `--port <n>` | App port to proxy to (default `4000`) |
| `--client-dir <path>` | Built web client dir (default: auto-detected `packages/client/dist`) |
| `--letsencrypt` | Install certbot and obtain a cert (adds HTTPS + HTTP→HTTPS redirect) |
| `--email <addr>` | Registration/expiry email for Let's Encrypt |
| `--no-static` | Pure reverse proxy (don't try to serve `/assets/` from disk) |
| `--yes`, `-y` | Non-interactive; use defaults for anything not passed |

What it does (platform priority: **Fedora/RHEL → Debian/Ubuntu → macOS → Windows** best-effort):

- Installs nginx if missing, writes a site to `conf.d/<domain>.conf`, tests, and reloads.
- Opens ports 80/443 (firewalld or ufw).
- On **SELinux** (Fedora/RHEL) sets `httpd_can_network_connect` so the proxy doesn't `502`.
- Serves the client's immutable `/assets/` straight from disk **when nginx can read them** — and automatically **falls back to a pure proxy** when it can't (e.g. the app lives under a `0700` home dir / `user_home_t`, where the system nginx user has no access; the Mu node server then serves its own static files). Everything else (SPA shell + SSR, REST API, WebSockets, HLS/streaming) is proxied to the app, with WebSocket upgrade, `proxy_buffering off`, and long timeouts for streaming.
- With `--letsencrypt`, installs certbot and issues the cert with the **webroot** authenticator plus the nginx *installer* (auto-renew via certbot's systemd timer). It deliberately does **not** use `certbot --nginx`: the catch-all proxy would forward the ACME challenge to the app and serve SPA HTML instead of the challenge file, so the site config serves `/.well-known/acme-challenge/` from `/var/www/certbot` directly.

> **Let's Encrypt prerequisites:** the domain's DNS must point at your public IP, and your router must forward **ports 80 _and_ 443 to nginx** — not to the app's port (HTTP-01 validates over port 80). If the cert step fails (e.g. "Timeout during connect"), the HTTP site keeps serving — fix forwarding/DNS and re-run just the cert step with the same authenticator the script uses:
> ```bash
> sudo certbot run --authenticator webroot --webroot-path /var/www/certbot \
>   --installer nginx -d mu.example.com --redirect -m you@example.com --agree-tos
> ```
> The app's own `tls.*` config (in `config.yml`) should stay disabled when nginx terminates TLS — let nginx handle HTTPS and proxy plain HTTP to the app.

### Auto-deploy (push-to-deploy)

Make the box update itself on every `git push` to `origin/main`:

```bash
pnpm autodeploy install     # install + start the mu-autodeploy user service
pnpm autodeploy status      # state + recent deploy log
pnpm autodeploy logs        # follow data/logs/auto-deploy.log
pnpm autodeploy uninstall   # stop + remove the watcher
```

`scripts/auto-deploy-watch.sh` polls `origin/main` (default every 60s, `MU_DEPLOY_POLL_SECONDS`); on a new commit it runs `git reset --hard` → `pnpm install` → `pnpm build` → `pnpm db:migrate`, then **restarts the `mu-server` user service** and health-checks it. The old server keeps serving until a build succeeds, so a broken build never takes the site down. It **skips the deploy if the working tree is dirty**, so uncommitted local edits are never clobbered — commit or stash first. (On Windows it restarts the legacy "Mu Server" scheduled task instead.)

### Manual deploy to a remote host

`pnpm deploy` (`scripts/deploy-fedora.sh`) is the canonical low-downtime deploy: it pushes the current branch, then over one SSH session pauses the auto-deploy watcher, syncs, **builds while the old server keeps serving**, migrates, restarts, and waits for a healthy HTTP response — finally verifying the public URL from outside. It exits non-zero on any failure rather than silently "succeeding" with a broken site.

```bash
pnpm deploy                 # push + remote build + restart + verify
pnpm deploy -- --no-push    # assume HEAD is already on origin
```

Configure the target with `MU_REMOTE_HOST`, `MU_REMOTE_PATH`, `MU_DEPLOY_BRANCH`, and `MU_PUBLIC_URL`.

### Restarting the server

```bash
pnpm service restart     # systemd user service (Linux) — see above
pnpm service status
pnpm service logs
```

On a Windows install the service is managed with NSSM instead (`nssm restart mu-server`); see `pnpm setup:service` below.

### Auto-start service on boot:
`pnpm setup:service` — Auto-start on boot
- Windows: creates NSSM service (installs nssm if needed), offers nginx too
- Linux: creates systemd unit, enables + starts
- macOS: creates launchd plist, loads it

`pnpm uninstall` — Clean removal
- Stops and removes all services (NSSM/systemd/launchd)
- Kills orphaned FFmpeg processes
- Optionally deletes data (DB, config, cache)
- Removes install directory

### Update installation to latest release:
`pnpm update` — Fetch latest release
- Downloads from GitHub releases API
- Creates timestamped backup
- Runs upgrade-patch.sh if present in the release
- Installs deps, builds, runs migrations, restarts

---


### GPU Doctor

If you're experiencing slow transcoding, encoding failures, or GPU-related issues, Mu includes a **GPU Performance Doctor** utility that can diagnose and fix common problems on any platform.

The scripts are located in `src/scripts/gpu-doctor/`. Pick the one for your environment:

```bash
# Linux / macOS / Git Bash / WSL
bash src/scripts/gpu-doctor/gpu-doctor.sh

# Windows PowerShell
.\src\scripts\gpu-doctor\gpu-doctor.ps1

# Windows CMD (or double-click)
src\scripts\gpu-doctor\gpu-doctor.bat
```

**What it checks:**

- **GPU detection** — NVIDIA via nvidia-smi, with AMD/Intel/Apple Silicon awareness
- **Thermals** — temperature, fan speed, thermal/power/HW throttle detection
- **NVENC encoder** — utilization %, active sessions, saturation warnings
- **VRAM pressure** — usage percentage with capacity warnings
- **GPU processes** — identifies apps (Blue Iris, OBS, etc.) competing for NVENC
- **FFmpeg** — version, NVENC/CUVID/CUDA availability
- **Power plan** — Windows plan, macOS Low Power Mode, Linux CPU governor
- **Driver version** — flags outdated drivers
- **Clock speeds** — current vs max boost

**What it can fix** (interactively, or automatically with `--auto`):

- Switch power plan to High Performance
- Raise GPU power limit to maximum
- Set CPU max processor state to 100%
- Enable GPU persistence mode (Linux)
- Set CPU governor to performance (Linux)
- Disable Low Power Mode (macOS)

**Flags:**

| Flag | Description |
|------|-------------|
| `--report-only` | Diagnostics only, no fix offers |
| `--auto` | Apply all safe fixes without prompting |
| `--json` | Machine-readable JSON output |

The bash script handles Windows (Git Bash/MSYS2/WSL), macOS, and Linux with platform-specific checks. The PowerShell script is Windows-native with identical analysis logic.


## License

**Mu Personal-Use License** — a source-available (not open-source) license. See [LICENSE.md](LICENSE.md) for the full text.

In plain terms:

- ✅ **You may** self-host, run, and **modify** Mu for your own **personal use**, on systems you control.
- ❌ **You may not** **distribute** it — in source or binary form, original or modified, for free or for a fee (no publishing, sharing, public forks, or hosting it for others).
- ❌ **You may not** use it for any **commercial** purpose — selling it, offering it as a paid/ad-supported service, or building a product or service from it.

Copyright © 2026 Ryan Weiss. All rights reserved. This summary is for convenience only; the [LICENSE.md](LICENSE.md) text governs. For distribution or commercial use, contact the copyright holder for a separate license.
