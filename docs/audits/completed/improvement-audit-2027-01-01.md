# Improvement Audit — 2027-01-01

## 1. Summary
- Project: Mu
- Working directory: /home/rw3iss/Sites/mu
- Scope: features added 2026-12-28 … 2026-12-31 (git `7c432b5..daf8fc9+`): API access + help, share-link scoping, upload detect/placeholders, processing badge, zoom widget, Mu ratings, playlists tabs/new playlist, snippet dialog, library stats + URL filters, subtitle conversion/repair/backfill.
- Status: completed (2027-01-01)
- Total findings: 70 (UI: 23, styling: 5, server: 25, client state: 17)

| Phase | pending | done | skipped | blocked |
|---|---|---|---|---|
| A (low risk) | 0 | 48 | 0 | 0 |
| B (medium risk) | 0 | 18 | 0 | 0 |
| C (plan) | 0 | 0 | 4 | 0 |

Shared prep (done before work): `@mu/shared` gained `Movie.muRating/muRatingCount`, `SubtitleBackfillStatus`, `JobStartedResponse`, `displayCodeName()`.

## 2. UI & UX improvements (client)
IDs `U1…U23`. Paths under `src/packages/client/src/`.

| ID | Finding | Location | Fix | Risk | Phase | Status |
|---|---|---|---|---|---|---|
| U1 | Processing/uploading strip text unreadable in light theme (theme text on fixed dark bg) | `components/movie/ProcessingBadge.module.scss:11`, `components/library/UploadingMovies.module.scss:23` | `--on-dark-text-*` tokens | low | A | done |
| U2 | Every card's ProcessingBadge is a live region (`role=status`) | `ProcessingBadge.tsx:15` | drop role, add aria-label | low | A | done |
| U3 | "Processing 100%" wraps on 80px list poster | `MovieListItem.tsx:72` | `compact` prop (percent only) + nowrap | low | A | done |
| U4 | Stats panel header (segmented control) overflows on phones | `LibraryStats.tsx`, `Panel.module.scss` | header wraps on mobile; shorter labels | medium | B | done |
| U5 | StatColumns axis labels overlap on mobile; ~100 tab stops; no onBlur reset | `components/stats/StatColumns.tsx` | fewer labels on narrow widths, columns `tabIndex=-1` + onBlur | medium | B | done |
| U6 | Segmented toggle implemented 3×, no arrow keys | `LibraryStats.tsx`, `layout/BrowseModeToggle.tsx`, `discover/IncludeToggle.tsx` | shared `common/SegmentedControl` (roving tabindex) | low | B | done |
| U7 | Settings switch copied 4×, no focus-visible | `PlaylistFormModal.module.scss`, `Settings.module.scss`, `Plugins.module.scss`, `settings/Matching.module.scss` | shared `common/Switch` | medium | B | done |
| U8 | Playlist form labels not associated | `playlists/PlaylistFormModal.tsx` | ids / htmlFor / aria-labelledby | low | A | done |
| U9 | New playlist shows error + success toast together | `playlists/NewPlaylistModal.tsx` | success only when added | low | A | done |
| U10 | Developer policy toggles stay flipped on save failure | `pages/settings/Developer.tsx:390` | rollback | medium | B | done |
| U11 | Admin token revoke / app disconnect skip confirmation; ghost variant | `Developer.tsx` | ConfirmDialog + danger variant | medium | B | done |
| U12 | Native `<select>` in Developer settings | `Developer.tsx:249,440` | common `Select` | low | A | done |
| U13 | Load errors render as empty lists; text "Loading…" | `Developer.tsx`, `help/HelpPage.tsx` | error state + Retry, Spinner | low | A | done |
| U14 | Snippet "Cancel" deletes the clip without confirm | `player/SnippetDialog.tsx` | label "Discard", danger | medium | B | done |
| U15 | "Hide Recording" ambiguous | `player/controls/settings/mainItems.tsx` | "Hide Record Button" (docs) | low | A | done |
| U16 | Dimmed record button stays dim on keyboard focus | `PlayerControls.module.scss` | `:focus-visible { opacity:1 }` | low | A | done |
| U17 | Device-code input unlabeled, error not announced | `pages/LinkDevice.tsx` | aria-label, describedby, role=alert | low | A | done |
| U18 | Help page nests `<main>`; no aria-current | `help/HelpPage.tsx` | section + aria-current | low | A | done |
| U19 | Help "Expand all" no-op on 2nd click | `help/HelpPage.tsx` | generation counter key | low | A | done |
| U20 | Mu chip rule differs between cards and movie page | `movie/MovieScoreChips.tsx`, `movie/ExternalRatings.tsx` | one rule, shared | low | B | done |
| U21 | Long names overflow member-ratings grid | `MemberRatingsModal.module.scss:97` | `minmax(0,1fr)` | low | A | done |
| U22 | Zoom-step setting copy outdated ("− A +", no Dashboard) | `pages/Settings.tsx`, `_variables.scss` comment | copy fix | low | A | done |
| U23 | Zoom buttons below touch size | `ZoomControl.module.scss` | larger on mobile | low | A | done |

## 3. Styling & design system

| ID | Finding | Location | Fix | Risk | Phase | Status |
|---|---|---|---|---|---|---|
| S1 | Literal white on accent fills | `ActiveFilterChips`, `ExternalRatings .mu`, `MovieScoreChips .mu`, playlist switch knob | `--color-btn-text` | low | A | done |
| S2 | Fallbacks on tokens that exist | ZoomControl, StatColumns, ProcessingBadge, UploadingMovies, MemberRatingsModal, LibraryStats, StatBarList | remove | low | A | done (IncludeToggle keeps non-existent `--color-accent-soft` fallback: replacing it changes the look) |
| S3 | Raw sizes/radii/timings where tokens exist | Developer, UploadingMovies, HelpPage, ExternalRatings, LinkDevice, MemberRatingsModal, StatBarList, StatColumns, ProcessingBadge | tokens | low | A | done |
| S4 | Processing vs uploading strip styled twice, differently | ProcessingBadge / UploadingMovies scss | one shared strip style | low | A | done |
| S5 | Field overrides bypass global input style; `.seeStats` duplicated; help buttons raw; record dot color literal | Developer, PlaylistFormModal, LinkDevice, Dashboard/Library scss, HelpPage, PlayerControls | global input, shared text-link, Button, token | low | A | done |

## 4. Architecture & code quality

### Server (`src/packages/server/src/`)

| ID | Finding | Location | Fix | Risk | Phase | Status |
|---|---|---|---|---|---|---|
| V1 | **Subdl key sent to caller-supplied URL (SSRF + key leak)** | `stream/subtitles/subtitle-search.service.ts` downloadFromSubdl | allow only relative paths / `dl.subdl.com` | high | A (security fix) | done |
| V2 | Token verifier caches misses forever (memory growth, DB query per bogus token) | `common/api-access/api-token.verifier.ts` | don't cache misses / cap + expire | medium | B | done |
| V3 | Rate limits bypassable via spoofed X-Forwarded-For (`trustProxy: true`) | `main.ts`, `common/rate-limit/rate-limiter.service.ts`, `stream.controller.ts` | trustProxy loopback; key on `req.ip` | medium | B | done |
| V4 | Concurrent backfill jobs clobber state / double-download | `stream/subtitles/subtitle-repair.service.ts` | running guard; merge state | medium | B | done |
| V5 | Backfill: no pause on miss; provider errors counted as not-found | `subtitle-repair.service.ts`, `subtitle-search.service.ts` | pause every search; strict search reports provider errors; don't cache error-empties | medium | B | done |
| V6 | Unfinalized uploads tracked forever → Processing cards never clear | `library/library-upload.service.ts` | TTL on tracked imports | medium | B | done |
| V7 | Upload reported skipped because an earlier scan finished | `library-upload.service.ts` | start deadline only after a scan that began after finalize | medium | B | done |
| V8 | Stats ignore rating changes (fingerprint) | `library/stats/library-stats.service.ts` | add entity_ratings to fingerprint | low | A | done |
| V9 | List cache not cleared on rating change | `movies/ratings.service.ts` | invalidate list cache | low | A | done |
| V10 | Boot Mu-rating recompute rewrites every row | `movies/ratings.service.ts` | update only changed rows | low | A | done |
| V11 | `mu_rating` columns missing on fresh DB | `database/database.service.ts` | guarded ALTERs | low | A | done |
| V12 | Repair renumbers externals; setTracks drops codec/forced | `subtitle-repair.service.ts`, `subtitle-tracks.repository.ts` | keep indices; persist codec/forced | low | B | done |
| V13 | Exported sidecars left on failed conversion / duplicated on retry | `conversion.service.ts`, `subtitle.service.ts` | cleanup on failure; reuse identical sidecar | low | A | done |
| V14 | Four copies of "parse scopes JSON" | api-access services + verifier | one `parseScopes` | low | A | done |
| V15 | Conversion parses/writes subtitle JSON inline | `conversion.service.ts` | use SubtitleTracksRepository | low | A | done |
| V16 | Device token issued for unapproved user / empty scopes | `api-access/device-auth.service.ts` | reject | low | A | done |
| V17 | Any member can deny another's pairing code | `device-auth.service.ts` | rate-limit per user | low | C | skipped — nuisance only (codes are 8 random chars, expire in minutes); revisit if abused |
| V18 | `upload/pending` exposes every uploader's paths | `library-upload.service.ts` | filter by caller (admins see all) | low | A | done |
| V19 | Upload poll: one query per tracked file | `library-upload.service.ts` | single IN query | low | A | done |
| V20 | Detect vs importer disagree on extras root | `library-upload.service.ts`, `video-importer.ts` | same args | low | A | done |
| V21 | Stats cast count > Library view for name-merged people; billing index mismatch | `movie-list-filters.ts`, `library-stats.service.ts` | list filter also matches id-less same-name entries (`castName`); billing from raw index | low | A | done |
| V22 | Genre LIKE doesn't escape wildcards | `movie-list-filters.ts` | json_each equality | low | A | done |
| V23 | Rating subqueries evaluated 2–3× | `movie-list-filters.ts` | accept (cheap) | low | C | skipped — accepted: subqueries are cheap at this size |
| V24 | Stats build blocks event loop ~0.5s | `library-stats.service.ts` | acceptable; revisit for big libraries | low | C | skipped — acceptable at ~3k movies; revisit for much larger libraries |
| V25 | Stale comments (upload "drop eventually", api-apps FK cascade) | `library-upload.service.ts`, `api-apps.service.ts` | fix comments | low | A | done |

### Client state / services / shared

| ID | Finding | Location | Fix | Risk | Phase | Status |
|---|---|---|---|---|---|---|
| K1 | **Upload placeholders wiped before restore (reload recovery dead)** | `state/uploadingMovies.state.ts:38` | read stored value before the persist effect | high | A (bug fix) | done |
| K2 | Logout races in-flight rating-display load | `state/ratingDisplay.state.ts` | generation counter | medium | B | done |
| K3 | `saveRatingPrefs` no rollback | `ratingDisplay.state.ts` | rollback | low | A | done |
| K4 | Processing fetch responses out of order | `state/processing.state.ts` | sequence number + coalesce | medium | B | done |
| K5 | processingProgress not pruned on refetch | `processing.state.ts` | prune | low | A | done |
| K6 | Processing fetched twice at boot; no init guard | `processing.state.ts` | skip first ws:open, guard | low | A | done |
| K7 | fetchMovies has no stale-response guard | `state/library.state.ts` | request id | medium | B | done |
| K8 | One full refetch per imported file | `uploadingMovies.state.ts` | debounce; only on /library | low | A | done |
| K9 | Concurrent reconcile() | `uploadingMovies.state.ts` | share in-flight promise | low | A | done |
| K10 | Placeholders dropped on transient errors | `uploadingMovies.state.ts` | drop only on 401/403 | low | A | done |
| K11 | Timers never cleared | `uploadingMovies.state.ts` | track + clear | low | A | done |
| K12 | `zoomStep` separate from UI-setting signal | `state/zoom.state.ts` | use shared UI-setting signal | low | A | done |
| K13 | baseZoomLevel not reactive to OS theme in auto | `zoom.state.ts`, `themes.state.ts` | reactive resolved mode | low | C | skipped — no effect today (only `default` has a zoom base); do with the first theme that adds one |
| K14 | Intl.DisplayNames wrapper on client + server | `libraryUrlFilters.ts`, `library-stats.service.ts` | shared `displayCodeName` | low | A | done |
| K15 | `SubtitleBackfillStatus` client-only type | `services/subtitles.service.ts`, controller | shared type | low | A | done |
| K16 | `muRating` re-declared 3× on client | MovieScoreChips, ExternalRatings, Watchlist, library.state | shared `Movie` | low | A | done |
| K17 | Filter-param list written twice; misplaced JSDoc in upload types | `libraryUrlFilters.ts`, `shared/types/upload.ts` | single const; move doc | low | A | done |

## 5. Recommended execution plan
- **Phase A** — all items marked A above (low risk, includes the two confirmed bugs V1 and K1).
- **Phase B** — items marked B: behavior-affecting fixes (concurrency, rollbacks, trustProxy, shared Switch/SegmentedControl, confirmations). Per the user's standing instruction ("act, don't ask" for reversible in-scope work) these are applied in the same pass.
- **Phase C** — V17 (per-user pairing rate limit), V23 (accept), V24 (stats build off-thread, only if the library grows a lot), K13 (reactive resolved theme mode; needed once a theme adds a zoom base). Plan only.

## 6. Progress log
- 2027-01-01 — Audit written from three parallel read-only reviews (client UI, server, client state).
- 2027-01-01 — Phase A + B applied by four workers with disjoint file sets (subtitles/conversion; server api/upload/stats; client state; client UI). Verification: server `tsc --noEmit` clean, vitest 287/287; client `vite build` OK; client tsc shows no new errors in changed files (3 pre-existing: MovieListItem PluginSlot Movie, Settings ItemSpacing, Settings skipTimes).
- 2027-01-01 — Docs: CLAUDE.md (Hide Record Button / Discard, upload pending scope + 2h expiry, trustProxy loopback + `MU_TRUST_PROXY`, `castName`), docs/help/api.md (`castName`, exact genre match, upload pending), COMPONENT_INDEX.md (Switch, SegmentedControl, mu-rating, `.text-link`, ProcessingBadge `compact`, `poster-strip` mixin).

## 7. Closing notes
- New shared pieces: `common/Switch` (replaced 9 toggle copies), `common/SegmentedControl` (stats, browse mode, Discover include toggle), `poster-strip` + `text-link` mixins, `components/movie/mu-rating.ts`, server `parseScopes`, `serializeTracks`, `searchDetailed`, shared `displayCodeName` / `SubtitleBackfillStatus` / `JobStartedResponse`.
- Behavior changes to watch: `trustProxy` is now loopback-only (set `MU_TRUST_PROXY` if a non-local proxy is added); `/library/upload/pending` is per-user; unfinalized upload tracking expires after 2h; the Mu chip shows only when another member rated.
- Not in scope, noticed: Developer settings token/app tables scroll sideways on phones.
