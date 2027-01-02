# COMPONENT_INDEX.md — Mu client

The reuse manifest for `src/packages/client`. **Consult this before building** and
**update it after** — every new shared component, hook, util, service, or SCSS
mixin/class gets a row: `path · purpose · reuse-for`. Reuse or extend before
creating anything new. (Seeded with the Profile/Members feature + the primitives
it leans on; extend it as the app grows — it is not yet exhaustive.)

## Components

| Path | Purpose | Reuse for |
|---|---|---|
| `components/common/Avatar.tsx` | Round user avatar (photo or gradient initial fallback) | Anywhere a user is shown — profile header, member rows, sidebar |
| `components/common/Panel.tsx` | Titled surface panel (header + actions slot + body) | Sectioning any page into Deep-Space panels |
| `components/common/MediaCard.tsx` | Poster/portrait tile with title/subtitle/badge/overlay slots + href | Movie/person/collection tiles, favorites grids |
| `components/common/Button.tsx` | Button (primary/secondary/ghost/danger, sizes, loading) | Any action button |
| `components/common/Switch.tsx` | On/off switch: checkbox with `role="switch"`, focus ring. Props `checked`, `onChange(checked)`, `label?`, `ariaLabel?`, `ariaLabelledby?`, `ariaDescribedby?`, `disabled?`, `id?`, `title?`, `class?` | Every settings/boolean toggle (Settings, Plugins, Matching, Developer, Music settings, playlist form) — never copy the old `.toggle`/`.toggleTrack` SCSS |
| `components/common/SegmentedControl.tsx` | Segmented single-choice group (`role=radiogroup`, roving tabindex, Arrow/Home/End). Props `value`, `options: {value,label,title?,ariaLabel?}[]`, `onChange`, `size?: 'sm'\|'md'`, `ariaLabel?`, `class?`, `classes?: {root,segment,active}` to restyle | Mode switches and small option sets (LibraryStats, BrowseModeToggle, IncludeToggle) |
| `components/common/ToggleButton.tsx` | Pressed/unpressed toggle with icon + loading | On/off settings, filter chips |
| `components/common/Select.tsx` | Themed dropdown (never a native `<select>`) | Any single-choice control |
| `components/discover/SeedSearch.tsx` | Discover seed box: one field, movie + person SSE streams in parallel, grouped live panel (All / Movies / People tabs, library filter, sort, 20-row paging → `loadMore()` TMDB pages, In library / Not in library marks, keyboard nav) | Any combined multi-type federated search picker |
| `components/common/EntitySearchInput/useSearchStream.ts` | Federated SSE search hook: alias-key merge, `(page, tier, score)` order, `hasMore` + `loadMore()` (movie/person `?page=`) | Live search in any picker; `viewSearchHit(hit)` opens a hit's page |
| `components/common/ZoomControl.tsx` | `ZoomControl` (− 100 + card-size widget, middle shows the zoom percent, click it = reset) + `ZoomArea` (CSS `zoom` wrapper that scales cards, text and padding) | Any card/row listing that needs a size control — pair with `useZoom(pageKey)` |
| `components/movie/ProcessingBadge.tsx` | "Processing N%" strip on a poster while the movie's transcode/convert job is queued or running (live via `processing.state`). `compact` = percent only (small posters). Not a live region | Any card that shows a library movie (parent must be `position: relative`) |
| `components/common/Spinner.tsx` | Loading spinner (sizes) | Loading states |
| `components/common/SmartImage.tsx` | Lazy image with skeleton + fallback label/icon | Posters, backdrops, avatars |
| `components/common/Toast.tsx` + `state/notifications.state.ts` | Toasts via `notifySuccess/Error/Warning/Info` | Save/feedback notifications |
| `components/common/ConfirmDialog.tsx` (+ `hooks/useConfirm`) | Confirm modal | Destructive confirmations |
| `components/profile/ProfileFavorites.tsx` | Favorites grid + movies/cast/director filter toggles (earliest-first) | A user's favorites on a profile |
| `components/profile/ProfileHistoryList.tsx` | Recently-watched rows with per-movie resume position bar | A user's watch history |
| `components/profile/WatchingNow.tsx` | Backdrop-led "Watching Now" tout with live progress | Surfacing a user's active session |
| `pages/Profile/ProfilePage.tsx` | Social profile — `/profile` (edit) + `/profile/:username` (read) | The profile route |
| `pages/Members/MembersPage.tsx` | Members directory (gated by the system setting) | The `/members` route |
| `components/playlists/PlaylistFormModal.tsx` | Playlist details form modal (name, description, Public View/Edit) | Creating or editing any playlist |
| `components/developer/ScopePicker.tsx` | API-scope checkboxes + presets (`ScopePicker`), compact `ScopeChips` | Anything that grants/limits API scopes (tokens, apps, /link) |
| `pages/help/HelpPage.tsx` | Renders server Markdown help docs; `##` sections collapsible for long refs | New help pages = just add `docs/help/<slug>.md` |
| `components/movie/mu-rating.ts` | `shouldShowMuRating(count, viewerRated?)` — the one Mu-rating visibility rule (someone other than the viewer rated) | Any Mu rating chip/badge (`MovieScoreChips` takes `viewerRated?`, `ExternalRatings` takes `userRated`) |
| `components/movie/MemberRatingsModal.tsx` | Mu member ratings for a movie: average + 1–10 spread, scrollable list (name, rating, date; latest first) | Showing who rated an entity |
| `components/stats/StatBarList.tsx` | Horizontal single-hue bar list (label link, bar, count link, optional avatar + note, "Show all") | Any ranked count list (stats, top-N breakdowns) |
| `components/stats/StatColumns.tsx` | Time-series column chart with hover readout; each column can link | Counts per year / month |
| `components/library/DirectorFilterInput.tsx` | Combobox of library directors (name + count, `GET /movies/directors`), ↑/↓/Enter/Esc, × clears | The Library "Director" filter; pattern for other name filters (cast, studio) |
| `components/player/VolumeOsd.tsx` + `state/volumeOsd.state.ts` | Volume readout over the video after wheel/↑↓ changes; `nudgeVolume(steps)`, `wheelToVolumeSteps(e)`, `volumeStep` (Settings → Playback → Volume Step) | Any control that changes volume and should show feedback |
| `components/library/ActiveFilterChips.tsx` | Removable chip per active Library filter + "Clear all" | The Library filter row |
| `pages/LibraryStats.tsx` | `/library/stats` — library breakdown; rows link to person pages or filtered Library | The stats route |
| `components/playlists/NewPlaylistModal.tsx` | App-root host for `openNewPlaylist()` — creates the playlist, then adds the item | "New Playlist…" options in item menus |
| `components/common/ImageAttachment.tsx` | `useImageAttachment()` (pending image from file picker / paste / drag-drop, GIF·PNG·JPEG·WebP ≤ 8 MB, local preview) + `AttachImageButton`, `AttachmentPreview`, `AttachedImage` (inline capped image, click opens full) | Any composer that can attach an image (session chat, comments) — upload on send via `services/image-upload.ts` |
| `components/player/session/SessionRoster.tsx` | Session members with online dot (server socket presence), speaking / muted mic, Admin / Invited badges; `compact` = avatar strip | Showing who is in a shared session |
| `components/player/session/ChatPopups.tsx` | Chat pop-ups over the player + chat image large over the movie (portals into the fullscreen element) | Transient over-player message surfaces |

## Shared utilities & hooks

| Path | Purpose | Reuse for |
|---|---|---|
| `services/profile.service.ts` | Profile + Members + system-config API (`getMine`, `getByUsername`, `updateMine`, `getSystemConfig`, `setSystemConfig`, `listMembers`) | All profile/members data |
| `state/system.state.ts` | `showUsersInfo` signal + `loadSystemConfig()` / `setShowUsersInfoLocal()` | Reacting to the admin "Show Users Info" switch |
| `services/developer.service.ts` | Tokens, connected apps, device pairing, admin app registry/policy, help docs | Any API-access or help UI |
| `state/ratingDisplay.state.ts` | `shownRatings` (user toggles ∧ admin external switch), `loadRatingDisplay()`, `saveRatingPrefs()` | Gating any rating badge/chip by provider (`mu`/`imdb`/`tmdb`/`rt`/`mc`) |
| `state/newPlaylist.state.ts` | `openNewPlaylist({entity, kind})` → Promise of the created playlist (or null) | Adding a "New Playlist…" action anywhere |
| `utils/time-format.ts` | `clockFromSeconds()` (m:ss / h:mm:ss), `relativeTime()` | Durations, positions, "watched X ago" |
| `hooks/useZoom.ts` + `state/zoom.state.ts` | Per-page card zoom (UI setting `zoom.<pageKey>`, 5 levels). `THEME_BASE_ZOOM_LEVEL` maps a theme id to its 100% level (`default: 2`); each level ± `zoomStep`% (Settings → Appearance → Card Zoom Step, 15/20/25) | Dashboard, Library, Watchlist, Discover, Known For; any new listing. Resizes animate via the registered `--content-zoom` property (`--zoom-transition`, 500ms; off with reduce motion) |
| `state/libraryUrlFilters.ts` | Library filters ↔ URL (`filtersFromSearch`, `writeFiltersToUrl`, `libraryFilterHref`, `describeFilters`, `EMPTY_FILTERS`) | Linking into a filtered Library (`libraryFilterHref({ director: 'X' })`) |
| `services/library-stats.service.ts` | `GET /library/stats` | Library stats data |
| `hooks/useUiSetting.ts` | `useUiSetting(key, default)` — localStorage-backed signal | Persisted per-browser UI prefs |
| `services/image-upload.ts` | `validateAttachmentImage`, `imageFromDataTransfer`, `uploadImageFile(path, file)` (multipart `file` → JSON), `ATTACHMENT_ACCEPT` | Uploading an image attachment to any endpoint |
| `services/api.ts` | `api.get/post/put/patch/delete` (the only HTTP seam) | Any backend call — go through a `services/*.service.ts` |

## Shared SCSS (mixins · classes · tokens)

| Path | Purpose | Reuse for |
|---|---|---|
| `styles/_variables.scss` | All design tokens (`:root` custom props + `[data-theme=light]`) | Every color/space/radius/shadow/easing/z-index |
| `styles/_mixins.scss` | `@include mobile/tablet/desktop`, `card`, `hover-lift`, `glass`/`glass-surface`, `flex-center`, `truncate($n)`, `scrollbar`, `focus-ring`, `poster-strip` (dark status strip on a poster: ProcessingBadge, Uploading cards), `text-link`, `role-text($role, $size)` / `role-size($role, $size)` (themed text roles: page-title, section-title, label, body, subtext, card-title, button, input) | Layout + interaction patterns (auto-injected into every module) |
| `styles/global.scss` `.text-link` | Global accent text link (hover underline, focus ring); add a module class for size/spacing | "See stats" links (Dashboard, Library), any inline link-styled action |
| `components/common/Avatar.module.scss` | `.avatar` gradient-initial style | (via the `Avatar` component) |
| `components/common/Panel.module.scss` | `.panel` titled surface | (via the `Panel` component) |
