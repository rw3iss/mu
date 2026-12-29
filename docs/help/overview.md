# Help

Help pages for this Mu server. They are written in Markdown, and you can read them here or fetch them from the API (see the last section).

## Pages

- [Developer Guide](/help/developers): connect your own app, script or TV channel to Mu. It explains personal tokens, registered apps and device pairing, scopes, and how to play media.
- [API Reference](/help/api): every endpoint for client apps, with its scope, parameters and an example response.

## Your account and apps

- **Settings → Developer** lists your API tokens and the apps you connected. You can make a token or revoke one there.
- **/link** is where you approve a TV or device that shows you a pairing code.

## Reading help from the API

Signed-in members and tokens with the `library:read` scope can read these pages:

- `GET /api/v1/help` lists the pages (`slug`, `title`, `summary`).
- `GET /api/v1/help/<slug>` returns JSON `{ slug, title, summary, markdown }`.
- `GET /api/v1/help/<slug>?format=md` returns the raw Markdown.
- `GET /api/v1/help/<slug>?format=html` returns rendered HTML.
