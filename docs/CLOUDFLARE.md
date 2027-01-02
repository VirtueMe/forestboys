# Cloudflare — what the production site is made of

The site is the Cloudflare Pages project `forestboys` (Pages Functions in `functions/`, static app in `dist/`), plus one
separate worker for the live-update Durable Object. Since #175 `wrangler.toml` is **the source of truth** for bindings
and plain variables: Pages reads it because it has `pages_build_output_dir`. Secrets live in the dashboard only. This
document names every binding, variable and secret the code reads (names only, never values), and
`scripts/functions-convention.test.ts` fails when a function reads a name that is not listed here.

## Rules that have cost time

- **A name defined in both `wrangler.toml` and the dashboard fails the deployment** («Binding name 'X' already in use»).
  A failed deployment leaves the live one in place. When a name moves into the file, remove it from the dashboard
  (Production and Preview) in the same sitting as the merge, not earlier: a redeploy of `main` before the merge would
  build without it.
- **Build-time `VITE_*` values reach the build only from `[vars]` in the file**; the dashboard's variables are ignored for
  the build once the file is valid.
- **A new binding or secret reaches only deployments built after it was saved.** «Retry deployment» builds with the
  current settings.
- **The PWA service worker** keeps the previous app for two or three reloads after a deploy. A private window shows the
  new one.
- **Probing a deployment without secrets.** Every deployment has its own address: the first 8 characters of its id
  (the Cloudflare check on the commit links to it) plus `.forestboys.pages.dev`.
  - `POST /api/proposals/ingest` with an empty body: `401 Invalid signature` means `PROPOSALS` is bound; `500 PROPOSALS R2
    binding missing` means it is not.
  - `GET /images/x.jpg`: a plain `404 Not found` means `IMAGES` is bound; `error code: 1101` means it is not.

## Bindings (`wrangler.toml`)

| Binding | What | Used by |
|---|---|---|
| `milorg_users` | D1 database `milorg-users` | login and the user list (`functions/auth`, `_lib/oauth.ts`, `api/admin/users`) |
| `IMAGES` | R2 bucket `milorg-images` | `GET /images/*`, image upload on the pages editor |
| `IMAGE_MAKER` | service binding to the worker `milorg-image-maker`, which holds the Cloudflare Images binding (Pages cannot, #410) | `_lib/worker-image-maker.ts`, the card image upload; the editors' photo upload (#414) will use it too |
| `PROPOSALS` | R2 bucket `milorg-proposals` | bundles, their indexes and the ingest (`api/proposals`, `api/admin/proposals`); the trash of deleted entities under `deleted/` (`api/admin/deleted`, docs/TRASH.md) |
| `WORKING` | R2 bucket `milorg-working` | the working copies of saved, unpublished edits, `working/<kind>/<id>.json` (`_lib/working-copies.ts`, #521). The person, unit, location, station, event, transport, equipment, organization and outline editors write it (#539, #583, #584, #585, #610, #626, #627, #628) It also holds the page history under `revisions/` (docs/HISTORY.md) |
| `ASSETS` | the static app (`dist/`); Pages adds it itself, nothing to configure | the middleware fetches `index.html` through it to answer an entity page with 200 or 404 (#220) |
| `SITEMAP` | KV namespace: one key, the list of pages that exist (#220) | `functions/_lib/sitemap.ts`, `/sitemap.txt`, the 404 check in `functions/_middleware.ts`; every write that changes the set of URLs rebuilds it. Without it the middleware fails open (200) |
| `BUNDLE_EVENTS` | Durable Object `BundleEventsDO` of the worker `milorg-bundle-events` (deployed 2026-10-08) | the live-update stream `GET /api/proposals/events?channel=<slug>`; ingest broadcasts `bundle-created` on the bundle's channel (see below) |

R2 must be activated on the account before a bucket can exist. Use the Standard storage class (the free allowance
applies to Standard only).

## Plain variables (`[vars]` in `wrangler.toml`)

| Name | What |
|---|---|
| `GITHUB_CLIENT_ID` | the id of the GitHub OAuth app (public) |

## Secrets (dashboard only, Production and Preview)

| Name | Needed? | What it is for |
|---|---|---|
| `SESSION_SECRET` | required | signs the session cookie and the direct-login token |
| `NEO4J_URI`, `NEO4J_USERNAME`, `NEO4J_PASSWORD` | required | the connection every function uses to the graph (the Query API, `functions/_lib/neo4j.ts`) |
| `NEO4J_HTTP_URI`, `NEO4J_DATABASE` | optional | override the HTTP address and the database name derived from `NEO4J_URI` |
| `BOT_INGEST_SECRET` | required for bundles | signs `POST /api/proposals/ingest` (the bot, `scripts/bundles/send-bundles.ts`), the bot's run records (`POST /api/proposals/runs`), the request dispatch and the entity lookup/context endpoints |
| `GITHUB_CLIENT_SECRET` | for GitHub login | the OAuth app's secret |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | for Google login | the Google OAuth client |
| `ADMIN_EMAILS` | optional | comma-separated emails that become `admin` on their first sign-in |
| `GITHUB_TOKEN`, `GITHUB_REPO` | for outline bundles | a token with `issues:write`, and `<owner>/<repo>`: a bundle request opens a `bot-task` issue and ingest comments on it and closes it |
| `ADMIN_BASE_URL` | optional | the site's address in the review link ingest writes into that comment |
| `DIRECT_LOGIN_USERNAME`, `DIRECT_LOGIN_PASSWORD_HASH`, `DIRECT_LOGIN_USER_NAME`, `DIRECT_LOGIN_USER_EMAIL`, `DIRECT_LOGIN_ROLE` | optional | the direct (password) login of `/auth/token`; it is on only where both `DIRECT_LOGIN_USERNAME` and `DIRECT_LOGIN_PASSWORD_HASH` are set |
| `BOT_DISPATCH_URL` | **never in production** | the address of the local bot runner (`npm run dev:bot`); when set, a bundle request goes there and not to GitHub, and ingest dispatches resolve jobs to it |

## The image-maker worker (the Images binding)

Pages refuses `[images]` in `wrangler.toml` («Configuration file for Pages projects does not support "images"», the first
attempt at #410), and the Cloudflare docs describe the Images binding for Workers only. So the binding lives in
`workers/image-maker` (worker `milorg-image-maker`), which makes the two WebP sizes of an uploaded photo, and the Pages
project binds to it as `IMAGE_MAKER` (`[[services]]`). As with the Durable Object worker, a Pages deployment never deploys
another worker, so the deploy comes first and a binding to a worker that does not exist can fail the whole deployment.

- **Deploy** (needs `npx wrangler login`, or `CLOUDFLARE_API_TOKEN`, in a terminal): `npm run deploy:images`. It has no
  public address (`workers_dev = false`): only the service binding reaches it, so it takes no login.
- **What it does:** `POST /info` (the image bytes in, `{format, width, height}` out) and `POST /resize?width=<px>` (a WebP
  of that width, never enlarged). The code is `functions/_lib/image-maker-handler.ts`; the worker's entry only calls it.
- **Cost:** two transformations per upload (the 400 and 900 files); the size read is not one.
- **Locally:** `npm run dev:images` runs it on :8791, next to `npm run dev:worker`; without it the upload answers 503.

## The bundle-events worker (the Durable Object)

The class lives in `workers/bundle-events` (worker `milorg-bundle-events`). A Durable Object namespace is created when that
worker is **deployed**; the Pages project only binds to it, and a Pages deployment never deploys another worker. The
deploy comes first, then the binding in `wrangler.toml`: a binding to a worker that does not exist can fail the whole
deployment. Without the binding ingest and the review pages still work (`broadcast()` returns at once).

- **Deploy** (needs `npx wrangler login`, or `CLOUDFLARE_API_TOKEN`, in a terminal): `npm run deploy:do`. Its migration is
  `new_sqlite_classes`: Cloudflare's free plan allows only SQLite-backed Durable Objects, and the class keeps its
  subscribers in memory and uses no storage, so it makes no difference on a paid plan. Deployed once on 2026-10-08.
- **What it does:** ingest posts `{kind: 'bundle-created', bundleId}` to the channel of the bundle (an outline's slug, or
  `sanity-<type>`); anything subscribed to `/api/proposals/events?channel=<channel>` receives it as a server-sent event.
- **Streams are capped:** the object closes each stream after ten minutes, after an SSE `retry:` that makes the
  browser wait an hour before it reconnects. An open stream keeps the object awake and is billed by the second, and
  an old tab or installed app has no cap of its own (#245). The page closes its stream after the same ten minutes and
  opens it again when the tab is shown again.
- **Who listens:** only `OutlineDetail` (the «Forslag» tab of `/outlines/<slug>`, through `useEntityBundles`), and that tab
  lists the bundles that touch the entity `Outline:<slug>`. The bundle page `/admin/proposals/<bundleId>` and the list do not
  subscribe, and a bundle that does not touch the outline entity (the converted earlier absorptions of #158 touch
  `EquipmentType:berit`, `Unit:…`) is not shown on the outline page, live or not.
- **Check that the stream works** (locally, with `npm run dev:do` and `npm run dev:worker` running): subscribe with
  `curl -N 'http://localhost:8788/api/proposals/events?channel=<slug>'`, send a bundle for that channel with
  `scripts/bundles/send-bundles.ts`, and the `data:` line arrives.

Locally the binding comes from the copy of `wrangler.toml` that `npm run dev:worker` runs from; it shows `[not connected]`
until `npm run dev:do` runs the worker.
