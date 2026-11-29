# scripts/

Run from the repository root, with `npx tsx scripts/<folder>/<name>.ts`. They read
`data/` (local, gitignored: the Sanity exports) and `.env` relative to the working
directory.

| Folder | What it is |
|---|---|
| `sync/` | The live Sanity → graph bridge (`docs/SANITY-SYNC.md`). CI runs `sync-person`, `sync-transport`, `sync-location`, `sync-station`, `sync-outline`, `sync-link`, `sync-org`, `sync-event`, `sync-description`, `rebuild-sitemap` and `heartbeat` daily (`.github/workflows/sanity-sync.yml`). Also `reimport-events`, `import-missing-refs`, `import-person-descriptions`, and `import-outlines` (the only importer of `:Outline` nodes). |
| `sanity/` | Read-only looks at Sanity and at how far the graph has drifted: `sanity-sync`, `sanity-person-fields`, `sanity-event-fields`, and `sanity-export` (writes the `data/sanity-*.json` the others read). |
| `migrations/` | One-shot graph migrations. One that has run in production leaves the tree — git is the archive — so what is here is either still waiting for production or recent. |
| `seed/` | Reference data the app needs (`seed-roles`). |
| `e2e/` | The browser design checks (#139): `record-fixtures` records the pages of `e2e/pages.ts` from the local graph (a dry run unless `--write`; each page as a visitor, and, where it has one, in the edit mode an admin sees, #140), `replay-key` is how a recorded request is found again, and `flaky-summary` (plain `node`, run by CI) lists the tests that passed only on the retry in the job's summary (#149). |
| `bundles/` | Packages of entity snapshots (`docs/BUNDLE-FORMAT.md`, #159): `export-package` writes one for a list of entities, `package-to-bundle` compares a package with the graph and makes the review bundle of the difference, `send-bundles` sends bundle files to a site's ingest (signed, once each), and `split-minutes-package` rewrites an exported package's descriptions so the ANCC minutes are blocks and headings, cut into one section per numbered item, with the corrections of `ancc-corrections.json` applied (#259). `balder-day` turns one day of the Balder passenger spreadsheet (not in the repo) into a review bundle of the flight, its aircraft and the parent operations (#469). `balder-matches` finds the registered persons who may be passengers, writes them to a list in `data/balder/` to be marked «ja» or «nei» (a name and full birth date that agree have «ja» filled in; candidates the birth data speaks against are left out, #477), and keeps the answers in the private PROPOSALS bucket (`imports/balder/matches.json`; needs `BALDER_R2_TOKEN` in `.env`, a token with Object Read & Write on that bucket only (else `R2_CLOUDFLARE_API_TOKEN` is tried), or `--matches=<file>` for a local trial); `balder-day` links only the passengers with a «ja», in the table and in the day's people (#470). A «ja» later changed to «nei» takes the link out of the table at the next bundle, but the person stays among the day's people until an editor removes them. All are dry runs unless `--write`, and none writes to the graph. |
| `sync/backfill-images.ts` | Copies the Sanity photos to the IMAGES bucket (#412): every `Source` on `cdn.sanity.io` and every image a description links to, as the original (`?dlRaw=true` with `SANITY_READ_TOKEN`, SHA-1 checked), master + 400/900 px WebP through the door (`functions/_lib/store-image.ts`), then `Source.url` → `/images/<id>` with `sanityKey` kept, and the links in `Description.content` → `/images/<id>?w=900`. Dry run unless `--write` (the dry run does the whole job into a sink, and writes nothing); `--limit=N` and `--ext=heif,gif` for trials; production needs a go-ahead. Idempotent through the copied-list. The daily sync workflow runs it last (#413), so a photo that arrives from Sanity reaches our bucket the same night; it needs the `R2_*` and `SANITY_READ_TOKEN` secrets. |
| `tools/` | Small helpers: `hash-password`; `pull-production` (`npm run pull:graph`) empties the local graph and copies production's into it; `pull-production-r2` (`npm run pull:bundles`) does the same for the PROPOSALS bundle bucket, reading production through the Cloudflare API (`R2_CLOUDFLARE_API_TOKEN` with R2 read, used as `CLOUDFLARE_API_TOKEN` for the run; stop `dev:worker` first; `--to <checkout>` fills another checkout's bucket; `--local` copies the repo root's bucket instead of production's, `--from <checkout>` any checkout's). Both are dry runs unless `--write` (#195). |
| `tools/backfill-entity-records` | Writes the entity records (`proposals/by-entity/<entityId>/<bundleId>.json`, #273) of the bundles from before them, live and archived, into the local PROPOSALS bucket, then checks that none is left to write; `--drop-indexes` then removes the old `index.json` files, only when the check found none. A dry run unless `--write`; `--production` calls `POST /api/admin/proposals/entity-records` on the site (same code, in steps of a Worker's budget) until it is done, signed in with a short admin token from `SESSION_SECRET`. |
| `lib/` | Shared code. `person-rule`, `event-rule` and `import-missing-refs` are TypeScript ports of the Clojure import rules in `../migration/`; change a rule in both. `env.ts` decides which Neo4j a script talks to. `s3-bucket.ts` reaches the IMAGES bucket over R2's S3 API (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_IMAGES_BUCKET`) and gives a run the copied-list manifest `_meta/copied.json` (`functions/_lib/image-manifest.ts`, #409). |
| `bot/`, `prompts/` | The proposal bot: the local runner and the prompts it renders. |

## Local or production

A script talks to the local Neo4j (`.env`, which must be `localhost`) unless you pass
`--production`, which uses `.env.production` and prints the target first. Production
writes need your say-so each time.

Every script that can write is a **dry run unless you pass `--write`**, and the
`--production` banner says `read only` or `WRITING` from that same flag. `--dry`,
`--dry-run` and `--apply` are refused (exit 2), not ignored. `lib/env.ts` enforces
this at start-up, and `scripts/convention.test.ts` fails if a script reads an old
switch or opens a graph connection without going through `loadEnv`.
