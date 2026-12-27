---
status: draft
audience: developer (Benny) + future-Jan via UI
---

# Proposals — Sanity → Neo4j change review system

## Goal

Replace the "big-bang Sanity → Neo4j migration" with a **proposal flow** that
keeps the live graph stable and lets Jan approve or reject schema-shaped
changes one block at a time, from inside the existing admin UI.

The migration becomes a **proposal generator**, not a writer. It emits
candidate diffs to Cloudflare R2; the admin UI surfaces them as markers near
the data; Jan opens the marker, sees a side-by-side preview, and accepts or
denies per block, with an optional message captured into the audit trail.

## Scope (v1)

**Bundle is the proposal unit; entity is the review unit.** A single
outline-absorption can touch many entities in many ways — create new
nodes, modify PT blocks on existing nodes, add edges, archive the
outline once its content has been distributed. The bot generates one
**bundle** per outline-absorption; Jan reviews it **one entity at a
time**, accepting or denying each independently.

**Per-entity accept/deny within a bundle.** Each entity in a bundle
carries its own `pending | accepted | denied` status. Bundle is closed
once every entity is non-pending. If all entities deriving from an
outline end up accepted, the outline auto-archives.

**Apply is a single Neo4j transaction per accepted entity.** Creating
the entity, applying its PT body, attaching its outbound edges — all
one transaction. Partial application is forbidden. Edges to entities
that Jan has denied are dropped (with prior visual warning in the
preview — see "Edge-crossing policy" below).

**Every write is one-step revertible.** Whether it's the initial
import, an accepted bundle op, or one of Jan's manual edits, the
previous value of the block / edge / entity is preserved in-place so a
single click returns it to its prior state.

**Preview reuses live detail components via a composable swap.** Jan
clicks an entity in a bundle's review list → the same `PersonDetail` /
`UnitDetail` / etc. component renders, but with `useProposalEntityData`
in place of the live composable. Edges to not-yet-created entities
render as ghost chips that Jan can click through. See "Controller-view
preview" below.

## Data flow

```
Sanity (CMS)
    │  (one-shot or scheduled run)
    ▼
generator  ─── reads current Neo4j too, to skip already-aligned values
    │          and consults provenance stamps to decide drift state
    ▼  writes JSON
Cloudflare R2
    │
    ▼  GET via Worker
Worker (functions/api/proposals/[entityId].ts)
    │  recomputes current SHA from Neo4j, drops drifted entries
    ▼
Admin UI
    │  shows marker badge on entity views, opens diff preview
    ▼
Jan accepts / denies / reverts (with optional message)
    │
    ├─►  Neo4j write (the actual state change), stamping previous*
    └─►  R2: append to history/, move proposal into accepted/ or denied/,
            update manifest
```

## Provenance stamps

Every Sanity-sourced node and PT block carries lineage so the generator can
distinguish "untouched import" from "Jan edited this locally":

- `sanityId` — stable Sanity document ID
- `sanityRev` — Sanity's `_rev` at import time (cheap upstream-change check)
- `sanityImportedAt` — ISO timestamp
- `sanitySha` — sha256 of the imported value (stable-key-ordered JSON)

For PT blocks these live as properties on the block-level node (or on the
section node addressed by `blockPath`); for entity nodes they live on the
node itself.

### Origin of what a bundle creates, and the version of an outline

What an accepted bundle **creates** carries where it came from, on the node and on the edges it creates: for an
outline bundle `originOutline`, `originSha`, `originBundle` and `originSection`; for a package bundle `importedFrom`
and `originBundle`; a sync bundle stamps nothing (`SCHEMA.md`, *Origin stamps*). Written in the same transaction as
the entity; a bundle may not set them. None of them is a Sanity id or revision.

The **state** of what it creates is written the same way (#372, `SCHEMA.md`, *Publication state*): an outline or a package
bundle creates a `draft`, which only editors and admins see until one of them publishes it; a bundle derived from a Sanity
document creates `published`, like the sync. A bundle may not set `state` itself, neither in a new entity's props nor in
`set-props`: the validator refuses it at ingest, and the apply step writes the state last, so a props map cannot win. An
edge's `state` (`candidate`) is a different thing and is set by the bundle as before.

The **version of an outline** is a hash of its text (`outlineContentSha`, `functions/_lib/outline-version.ts`): the
blocks of its descriptions as a value, in `order`. It is the `outlineRev` of a bundle made from it, and it is the same
before and after the day Jan stops editing in Sanity, which Sanity's `_rev` is not. When a bundle made from an
outline is fully accepted, the outline is archived and records `absorbedSha` (the hash the bundle was made from) and
`absorbedBundle`. Its state is derived, never stored:

| State | When |
|---|---|
| `bundled` | a bundle made from it is open (waiting for Jan) |
| `new` | nothing of it has been absorbed |
| `absorbed` | its text is what the last accepted bundle was made from |
| `stale` | its text has changed since: a **new bundle** is what that calls for; nothing changes until Jan accepts it |

`GET /api/admin/outline/<slug>/version` gives the hash and the state (the admin's «request a bundle» reads it, and does
nothing for an absorbed outline); the bot's context (`/api/entity/Outline/<slug>/context`) carries `version` and
`produced` inside `outline`: what earlier accepted bundles made from it, each marked `olderVersion` when it was made
from an older text. For a stale outline the generator starts from `produced` and may propose `set-props`,
`set-description` and `modify-block` for what changed, and `delete-entity` or `remove-edge` for what the text no
longer supports, like any other op that Jan reviews. A changed outline that was absorbed is a new bundle; the old
one stays closed. Ingest does not refuse a bundle whose `outlineRev` is out of date by the time it arrives: the
outline is then stale, and a new bundle can follow.

### Drift detection — 2×2

|                            | Neo4j sha == sanitySha                  | Neo4j sha != sanitySha                              |
|----------------------------|-----------------------------------------|------------------------------------------------------|
| Sanity \_rev == sanityRev  | untouched on both sides                 | locally edited, no upstream change → **leave alone** |
| Sanity \_rev != sanityRev  | upstream changed only → **safe auto-propose** | both sides changed → **conflict proposal, Jan reconciles** |

Local-edit detection requires a hook: every admin-UI write path that
touches a Sanity-stamped block must append to the history log (see below)
and clear / invalidate `sanitySha` on that block. Without the hook, drift
is detected lazily by the generator and you lose the timeline.

## Single-step revert

Every write to a PT block — initial import, accepted proposal, manual edit
— stamps the block in Neo4j with:

- `previousValue` — full PT JSON of what was there before
- `previousSha` — its sha
- `previousAt` — ISO timestamp
- `previousSource` — `"sanity-import"` / `"proposal:<ts>"` / `"manual-edit"`

Revert = swap `previousValue` back in, then clear the `previous*` fields.
**One step back is the contract** — no infinite undo. The UI shows a small
"↶ Revert to <previousSource> from <previousAt>" affordance whenever
`previousValue` is non-null.

If Jan needs to go further back than one step, the durable history log
(below) is the source of truth.

## History log

Every write event (import, proposal accept, manual edit, revert) appends
one file to R2:

```
history/<entityId>/<ts>-<blockPath>.json
```

Append-only, no consistency concerns. Contains the event kind, the value
before, the value after, both shas, and the source/actor. Jan never sees
this directly in v1, but it's the recovery surface if the in-Neo4j
`previous*` fast-path isn't enough.

## R2 layout

```
proposals/bundles/<bundleId>/
  manifest.json                            ← entity list + per-entity status (the review unit)
  entity/<entityId>.json                   ← per-entity ops payload
  accepted/<entityId>-<ts>.json            ← archive + optional accept message
  denied/<entityId>-<ts>.json              ← archive + mandatory deny reason

proposals/by-entity/<entityId>/<bundleId>.json ← one record per entity and bundle, in any state (drives marker badge and the bundle page; see «Entity records»)
proposals/by-outline/<outlineId>/index.json ← which open bundles derive from this outline
proposals/by-source/sanity-<type>/index.json ← which open sync bundles come from this Sanity type

denied-corpus/<kind>.json                  ← cross-entity denial index (suppression + learning)
denial-analyses/<kind>/<entityId>/<ts>-<entitySlug>.json  ← Claude's structured analysis of one entity-level denial
history/<entityId>/<ts>-<eventKind>.json   ← append-only event log per entity (apply / revert / manual edit)
bot-history/<YYYY>/<MM>/<issueNumber>.json ← archived bot-task + bot-deny-analysis issues
```

`<bundleId>` is `bundle:<channel>:<isoTimestamp>` — the channel being the
outline id, or `sanity-<type>` for sync bundles (see "Bundle origin") — so
it's deterministic and human-readable in URLs. `<entityId>` keeps the `<Kind>:<slug>`
shape used elsewhere.

The **marker badge** for an entity lists
`proposals/by-entity/<entityId>/` with the custom metadata and counts the
records whose `status` is `pending` — bundles, not ops. One bundle touching
an entity = one badge, regardless of how many ops within the bundle target it.

**`<blockPath>.json`** — one file per PT block proposal, addressed by
stable block path (`section.<slug>.block.<blockKey>` or similar). Drift
checked individually so a one-character edit in section A doesn't dismiss
proposed changes in unrelated blocks.

## Review records: events, comments, archive and the list's index

*The shared decision of #191 (written down in #192).* Where per-bundle records live in R2, so that the six issues under #191
(#184 filters and paging, #185 status, #186 comments, #188 archive, #189 the page after delete, #190 events) agree. Each part
says whether it is **decided**, **proposed** (follows from what is decided, not yet built) or **open**. This is a prototype: the decisions are
ours, taken as we build, and changed on what the use of it shows.

### Why

A bundle does not remember what happened to it, cannot say what state it is in, and the reviewer cannot find, annotate or put
away the ones that matter. Found with the accept-test on production (2026-10-08): accept records carry no actor (`requireAdmin`
returns the user and `accept.ts` / `deny.ts` discard it), a refusal is written nowhere, sending a bundle again overwrites it
without a trace, «Slett» erases every object under the bundle, and the page shows none of it.

### The rule (decided)

R2 has **no append and no query**. So:

- A record that several people or processes can write is **one object per record**, never an entry in a shared file. Two
  editors on the same bundle never collide: there is no read-modify-write and no retry loop.
- What a *listing* must know goes into the object's **custom metadata** (strings, at most 2 KB in all), so one
  `list({ prefix, include: ['customMetadata'] })` answers counts and filters without reading a body. A listing returns 1,000 keys
  per call: continue with the cursor.
- A shared file with `If-Match` retries (see «Concurrency») is for the few indexes where a collision is rare and the content can
  be rebuilt.

### Layout

```
proposals/bundles/<bundleId>/
  manifest.json                            today     entity list + per-entity status
  entity/<entityId>.json                   today     per-entity ops payload
  accepted/<entityId>-<ts>.json            built     the ops that ran + message + the actor          (#190)
  denied/<entityId>-<ts>.json              built     the reason + the actor                          (#190)
  comments/<id>.json                       decided   one object per comment               (#186)
  events/<ts>-<kind>-<rand>.json           built     one object per event                 (#190)

proposals/index/<bundleId>.json            built     one row per bundle for the list, in the metadata (#184)
proposals/by-entity/<entityId>/<bundleId>.json  built     one record per entity and bundle, in the metadata (#273)
proposals/archive/<bundleId>.json          built     an archived bundle, whole, one object          (#188)
proposals/purged/<bundleId>.json           built     who purged an archived bundle for good, when, why (#188)
```

`history/<entityId>/<ts>-<kind>.json` stays where it is: it is the log of what changed *an entity* and outlives the bundle. The
new `events/` is the log of what happened *to the bundle*. They answer different questions, and an event for an accepted entity
may point at the history object.

### Entity records (built, #273)

A change to an entity can be in several bundles at once (the bot, a sync, a package, an outline re-run). The old
`proposals/by-entity/<entityId>/index.json` listed only the **open** bundles, held no changes, and was a shared file with
`If-Match` retries, which the rule above forbids for anything several writers touch. It is replaced by **one object per entity
and bundle**: `proposals/by-entity/<entityId>/<bundleId>.json`.

- **Body:** a pointer, `{ "bundleId", "entityId", "payload": "proposals/bundles/<bundleId>/entity/<entityId>.json" }`, never a copy
  of the ops: a copy would drift.
- **Custom metadata** (strings, 2 KB in all, so the lists are capped and the cap is marked with `…`):

  | key | value |
  | --- | --- |
  | `status` | `pending`, `accepted`, `denied`, `drifted` or `archived` |
  | `props` | the properties the `set-props` ops change, comma-separated |
  | `blocks` | the descriptions the ops touch: `description:<order>` for `set-description`, the `blockPath` for `modify-block` |
  | `edges` | the edges the ops add or remove, as `<type>:<to>`, comma-separated |
  | `ops` | the op kinds, comma-separated (`set-props,add-edge`, `create-entity`, `delete-entity`, `set-kind`, …) |

  The date is in `<bundleId>` (`bundle:<channel>:<isoTimestamp>`) and is not repeated. `props`, `blocks` and `edges` are what lets the
  page say that two pending bundles change the same field, without reading a payload.
- **One listing answers both questions.** `list({ prefix: 'proposals/by-entity/<entityId>/', include: ['customMetadata'] })`
  gives the marker badge (count `pending`) and the bundle page's «other bundles that touch this entity», in any state, with no
  body read. Continue with the cursor past 1,000 keys.
- **Writers:** ingest writes the record as `pending`; accept, deny, «Godkjenn alle» and `setAside` set `accepted`, `denied`
  and `drifted`; archive sets `archived` on the entities that were pending, and restore sets them back to `pending`. Each
  entity-in-bundle pair has one writer at a time (the manifest patch already serialises it), so there is no
  read-modify-write: a status change is a `put` of the same small object with new metadata. Like the list's row, a record is
  derived from the manifest, so a write that fails after the action it follows is logged and corrected by the backfill, never
  allowed to fail the action.
- **The pointer after an archive.** Archiving deletes everything under `bundles/<bundleId>/`, so `payload` then points at nothing,
  for the decided records as well as the `archived` ones (only the pending ones change status; an accepted or denied entity keeps
  what it was). The body is not rewritten, because that would be one write per entity of a bundle that can have hundreds. The rule
  is in the reader: it reads `payload`, and when that is not there reads `proposals/archive/<bundleId>.json` and takes
  `objects["entity/<entityId>.json"].value`. A purge removes that too; the record then says what it was (status, props, blocks,
  edges) and the page shows that the bundle is gone (`proposals/purged/<bundleId>.json` says who and why).
- **A record is not deleted when the entity is decided**, which is the point: «everything proposed for this entity» now exists.
  It goes with its bundle only on a purge.
- **Same-field flag:** two `pending` records of one entity that share a `props`, `blocks` or `edges` entry, or where one holds a `delete-entity` or `set-kind` op, are shown as a conflict on both
  bundle pages. Today the reviewer learns of it from the 409 `drift` on the second accept.
- **A re-run from the same channel links, it does not supersede** (decided for now: reversible, and a supersede rule can be
  added later without a change of layout). The older pending bundle stays reviewable and is shown beside the new one.
- **`by-outline` and `by-source` stay as they are** for now: they list open bundles by origin, not entities, and are a rare
  collision. Whether they get the same treatment is left until this has been used.
- **On the bundle page.** `GET /api/admin/proposals/<bundleId>` returns `related`: for each entity of the bundle, the other bundles
  that touch it, in any state, newest first (status, date, props, blocks and edges, and `shared`, what both change while both
  still wait). Under each entity row the page shows them in «Andre forslag for denne enheten»; a row that shares something with
  a pending bundle is marked and the block is open, and a notice under the summary counts the entities that overlap. Up to 30
  entities are listed one by one; a bigger bundle reads every record once (`listRecordsFor`), since a Worker has 1,000
  subrequests. The list is derived, so a failure to read it is logged and the page loads without it.
- **Migration:** `backfillEntityRecords` (`functions/_lib/entity-records.ts`) writes the records from the manifests and payloads,
  live and archived bundles alike: the status is the manifest's, a pending entity of an archived bundle is `archived`. It is
  derived, so it can be run again and puts a wrong record right. `scripts/tools/backfill-entity-records.ts` (dry run unless
  `--write`) does it locally, or with `--production` through `POST /api/admin/proposals/entity-records` with
  `{ "write": true, "cursor": … }`; a Worker has a subrequest limit, so each call spends a budget of 900 operations and answers
  with `next`, and the script repeats until it is null. After writing it runs a dry run and reports what is left. The old
  `index.json` files are deleted with `--drop-indexes` / `{ "dropIndexes": true }` once the new code is deployed, and the script
  drops them only when that dry run found nothing left. The endpoint deletes up to 100 a call (all 363 at once exceeded the
  Worker's resource limits) and the script repeats until none is left; until then the readers skip the key `index.json`. **Order in
  production:** deploy, `--production --write`, check the badges, `--production --write --drop-indexes`.

### Comments (decided and built, #186)

Two scopes, kept as **separate threads**: a **bundle** comment is about the bundle as a whole («test bundle», «Rolf has the
Persons»), a **detail** comment is about one entity in it («the sources need checking», why this one was denied). One record shape:

```json
{ "id": "2026-10-08T07-30-00.870Z-02cc", "type": "entity", "entityId": "Unit:kompani-linge",
  "at": "2026-10-08T07:30:00.870Z", "actor": { "name": "Rolf" }, "text": "Kildene må sjekkes." }
```

- `type` is `bundle` or `entity`; later an op or a block of a description can be another `type` without a change of layout.
  `entityId` is **mandatory for `entity`** and absent for `bundle`; the server checks it.
- `type` and `entityId` are also written as the object's custom metadata. The page lists once, shows the counts from that (the
  bundle's in the header, an entity's on its row), reads the bodies of what it displays (the bundle thread, the open entity), in
  parallel, and each block filters by `type` / `entityId`.
- Comments are **not events**: the log carries a pointer («Rolf commented on Unit:kompani-linge») and no text, so a comment can
  be corrected or removed without rewriting history. They follow the bundle into the archive.
- **Who and what** (decided as a prototype, revised on use): admins only, like the review endpoints. Plain text, at most 2,000
  characters. A comment is **not edited**: an editor removes it and writes it again, and **any admin may remove any comment**
  (these are notes between editors, and housekeeping includes tidying them). No «resolved» flag. When editors get access to the
  review pages, the rule becomes: an editor removes only their own comments (`comment.actor.id`), an admin any; not built, as
  only admins reach these endpoints today. The log records both
  («commented», «comment-removed»), with the entity if it is about one, and never the text.
- **The accept message and the deny reason stay where they are**: they are in the log and under the entity's row
  («Historikk», #190), so they are not copied into comments. A reviewer who wants to say more writes a comment.
- **Counts:** `GET /api/admin/proposals/<id>` returns `commentCounts` (`{ bundle, entities: { <entityId>: n } }`) from one listing
  with the custom metadata, no comment read; the list endpoint counts the `comments/` keys of the listing it already makes.
  A thread's bodies are read only when it is asked for: `GET …/<id>/comments?type=bundle` or `?type=entity&entityId=…`
  (`POST` adds one, `DELETE …/comments/<commentId>` removes one). A comment follows its bundle: deleted with it until the archive
  (#188) keeps it.
- **Shown** as a «Kommentarer» block under the bundle's summary and one under each entity row, each open when it has a comment;
  the list shows the number. Not yet in the preview window, and the «has a comment» filter is #184.

### Events (decided and built, #190)

One object per event, in `events/`, named by time, then kind, then a short random suffix (two events in the same millisecond),
so a plain listing returns them in order. Every event has `at`, `kind` and `actor`, then what is specific:

- **received** (how it arrived: the bot, a package, a sync run, a script; how many entities; pending or blocked and on what),
  **resent** (the statuses it replaced), **blocked** / **unblocked**,
- **accepted** (the entity, the message, a one-line summary of the ops), **denied** (the reason), **refused** (what and why, in
  words: «finnes allerede», the property that drifted), **accepted-all** (one event with the list of entities, not one per entity:
  a bundle of 287 entities must not write 287 objects),
- **commented** / **comment-removed** (a pointer, no text, built with #186), **archived**, **restored**.

The **actor** is the signed-in user from `requireAdmin` (`actorOf`: id and name, never the email); accept, accept-all and deny no
longer discard it, and it is on their `accepted/` / `denied/` / `history/` records too. Ingest is not a person: the actor is the
**channel**, `bot` (an outline), `package` or `sync` (`channelOf`). Code: `functions/_lib/bundle-events.ts`; the shape and the
Norwegian text of each event in `src/utils/bundleEvents.ts`. `GET /api/admin/proposals/<id>` returns `events` with the bundle.

- **A name change does not leave the old name in the history.** The event keeps the user's id and the name at the time; the bundle
  endpoint looks the names up by id in the users table when it returns the log (`withCurrentNames`), and falls back to the stored
  name for a user who is gone or when there is no table to ask (local dev without D1).
- **Recording never fails the action.** The accept has already changed the graph when its event is written; an error answer
  because the log could not be written would make the page say the opposite of the graph. A failure is logged
  (`console.error`) and the event is lost.
- **A resend leaves the log alone** and adds `resent`, with the counts of the statuses it replaced. A `refused` event is written
  for every refusal: the entity exists or a property changed (the entity is then set aside, #185), a block drifted, a link in the
  proposal leads nowhere. «Godkjenn alle» writes one `accepted-all` with the lists.
- **Delete** archives the bundle with its log (#188), so the log is part of the archive and is shown there, read-only.
- **Shown** as «Historikk» on the bundle page and, per entity, under its row. Not yet in the preview window.
- **Bundles that were in R2 before the log start empty.** The page says so; nothing is written from their manifests.

**Status** (#185, decided and built) is **derived**, never stored: `src/utils/bundleStatus.ts`, used by the list endpoint and the
bundle page. `pending` while any entity is pending, `closed` when none is (every entity accepted, denied or drifted), `blocked`
the one stored exception, and only while something still waits (a bundle with nothing left to decide is closed). The events must
never become a second source of truth that can disagree with the manifest.

- **`blocked` clears only when its child bundle is sent** (`revalidateParent` in ingest). It does not clear on its own when the
  missing target turns up in the graph some other way; the reviewer deletes the bundle or has it sent again. Re-checking the graph
  on every read of the list would be a query per bundle, and the case is rare.
- **A refused entity is set aside.** When accept (or «Godkjenn alle») refuses an entity for a reason that will not go away, namely
  the entity already exists or a property or description changed since the proposal was made, the entity becomes `drifted` in the
  manifest, carrying `refusal: [{ prop, expected, actual }]`, and leaves the open-bundle lists. It does not count as waiting, so
  the bundle can be `closed` (decided: «Lukket», not a label of its own; the counts say «satt til side»). The reviewer can still
  deny it (`deny` takes `pending` and `drifted`), which is how it is put away for good. A block drift (`modify-block` sha) is
  **not** set aside: reloading the page and looking again is the answer there.

### Archive (decided and built, #188)

«Slett» became **«Arkiver»**: the bundle leaves the lists and the by-outline / by-source indexes as before (its entity records get `status: archived`, #273), but is kept, with who,
when and why. R2 cannot move objects, and a bundle can have hundreds (the biggest of #158 has 287 payloads), so the archive is
**one object**, `proposals/archive/<bundleId>.json`: the summary below and `objects`, every object that was under the bundle's
prefix (manifest, payloads, `accepted/` and `denied/` records, comments with their metadata, the log) by its path below the prefix.
Code: `functions/_lib/bundle-archive.ts`; the shape, metadata and budget in `src/utils/bundleArchive.ts`.

- **Order, because there is no transaction:** whether it fits is checked first (a refusal writes nothing), then the reason's
  comment and the `archived` event are written (so the archived bundle says it), the archive object is written, the bundle leaves the indexes, and only then are the originals deleted. A failure half way leaves a bundle that is
  both archived and still there, and a second try finishes it. A restore writes the manifest last and removes the archive object
  last, for the same reason.
- **The reason is required** (at least 4 characters; the page asks) and is **also written as a comment on the bundle**
  («Arkivert: …»), before the snapshot, so it is in the bundle's thread, goes into the archive and is still there after a restore;
  the log has a pointer for it and the `archived` event with the reason, in that order. The reason stays on the archive object too:
  the list of the archive shows it from the metadata without reading a comment. The object's custom metadata is the summary of the row
  (id, summary, created, archived at / by, reason, status, counts, restorable; the long texts cut to stay under R2's 2 KB), so
  **one listing gives the whole archive** with no archived bundle read (`GET /api/admin/proposals/archive`). The name of who
  archived it is read by id when shown, like the log's.
- **Read** at `/admin/proposals/archive/<bundleId>`: read-only, with the entities, the comments and the log
  (`GET …/archive/<bundleId>`).
- **Restore** (`POST …/archive/<bundleId>/restore`, «Gjenopprett») only for a bundle **nothing of which was accepted**: an
  accepted entity's ops are in the graph, so that bundle stays an archived record. 409 if a bundle with the same id is there
  already. The objects come back as they were (the comments' metadata too), the pending entities are on the open-bundle lists
  again, and the log gets `restored`. An **optional reason** (the page asks; cancelling stops, an empty answer restores without one)
  is written like the archive's: a comment «Gjenopprettet: …» on the bundle, and the reason on the `restored` event.
- **Purge** (`DELETE …/archive/<bundleId>`, «Fjern for godt…», with a reason) removes the archive object for good. A short record
  stays, `proposals/purged/<bundleId>.json`: the summary, who archived it and why, who purged it and why. Nothing is purged
  by itself: no retention, the storage is small. The confirmation says what is lost.
- **Bounded:** archive and restore make about one operation per object and two per pending entity (its indexes): the biggest
  bundle of #158, all 287 entities pending, is under 900. A bundle that would need more than **950** is refused, with the number
  (413), before anything changes. A test counts the operations.
- **Which bundles can be archived:** any (pending, blocked, refused, accepted); an accepted one only to the archive, never a purge
  except through the archive.
- Sending a bundle again after it was archived makes a new bundle with the same id; archiving that one again overwrites the
  earlier archive object. Rare, and accepted.

### The list's index and its filters (decided and built, #184)

The list used to list every object under `proposals/bundles/` (the payloads, the intent locks…) and read each manifest in turn.
It now reads **one index object per bundle**, `proposals/index/<bundleId>.json`, whose **custom metadata is the row** the list
shows (`src/utils/bundleIndex.ts`: id, summary, created, last change, status, origin, counts, comments, entity kinds); one
listing returns every row, a call per thousand bundles, and **no object is read**. Code: `functions/_lib/bundle-index.ts`.

- **The row is derived** from the manifest and the comments, so it can always be rebuilt, and it is recomputed after every
  change to a bundle: ingest and a resend, accept, accept-all, deny, a refusal that sets an entity aside, a comment added or
  removed, a parent unblocked; archive removes it and restore brings it back. Two editors on the same bundle both recompute
  from the bundle as it is, so recomputing after the write is enough: no retry loop. A refresh that fails is logged and the
  action it follows is not failed; the row is wrong until the next change or a rebuild.
- **Rebuild:** `POST /api/admin/proposals/reindex` («Bygg indeksen på nytt» at the foot of the list) reads each manifest and
  rewrites every row, and drops the row of a bundle that is gone. It is the one path that costs a manifest read per bundle, so it
  is an explicit act. An **empty index is built once, by the first load** (the bundles from before the index).
- **The question** is the URL's query, so a link can be shared and the back button works: `status` (`pending`, the default, is
  the review queue; `blocked`, `closed`, `all`), `origin` (outline, package, sanity), `kind` (an entity type in it), `q`, `commented=1`,
  `sort` (`newest`, `oldest`, `pending` = most waiting, `touched` = last changed), `limit` (10, 20 or 40) and `offset`. The
  answer is `{ bundles, total, facets }`; the facets are the counts by status and the kinds there are, for the tabs and the menus.
  Filtering, sorting and paging are done in the Worker over the rows. A wrong or missing parameter is the default, so an old link opens.
- **The text finds** the summary, the bundle id, the origin and the outline. **Not the entity ids:** a bundle has up to hundreds,
  and the metadata is 2 KB. Finding an entity in a bundle is done on the bundle's page.
- **Archived bundles are not in the index:** Arkiv is a list of its own (#188), from the archive objects' metadata.
- **The bundle page** filters and pages its entities in the browser (the manifest has them all): the tabs by status with counts,
  a text on the entity id, the type, 10 / 20 / 40 a page. It **opens on what still waits**, and on everything when nothing does.
  The bar shows only above 10 entities.
- **Cost:** the list is `ceil(bundles / 1000)` R2 calls whatever is in the bundles (a test counts them); it was a listing of every
  object plus a read per bundle. Accept, deny and the others add one read, one listing and one write for their row. Cloudflare's
  limit on the operations of one request, and whether R2 calls count against it on this plan, has **not** been checked
  against the account; the numbers above are what the code does, and the archive refuses a bundle that would need more than 950.

### Open points

Decided by us while building, with the simplest choice first, and revisited when the use of the prototype shows it is wrong:

- Which filters the list gets (#184) is decided above (the review queue by default; closed ones are one tab away), and revised on use.
- Who may comment, edit and delete a comment (#186), and who may purge an archived bundle (#188).
- Whether the bundles already in production (the 28 of #158) get a first event written from their manifest, or start empty.

## Bundle origin

A bundle comes from one of three places (`functions/_lib/bundle-origin.ts`):

| | Outline (Claude) | Sanity sync (docs/SANITY-SYNC.md) | Package (docs/BUNDLE-FORMAT.md) |
|---|---|---|---|
| Manifest | `outlineId`, `outlineRev` | `origin: {type: 'sanity', sanityType, runAt}` | `origin: {type: 'package', site, madeAt}` |
| Per entity `derivedFrom` | `{outlineId, outlineRev, sectionPath?}` | `{sanityId, sanityRev}` | `{source: {site, path}}` |
| Channel (bundle id, live updates) | `<outlineId>` | `sanity-<type>` | `package-<site>` (`siteSlug`) |
| Source index | `by-outline/<outlineId>` | `by-source/sanity-<type>` | `by-source/package-<site>` |
| On full accept | outline archived (`obsolete-outline`) | — | — |
| GitHub issue, resolve dispatch | yes | no | no |
| `model`, `promptHash` | the bot's | `sanity-sync`, a rule version | none: `'none'` when left out |
| Bridge bookkeeping in the ops | not checked | not checked | refused (`sanity*`, hash stamps, `*_sourceRef`, `importedFrom`, `origin*`) |

Ingest takes exactly one of the three. Sync bundles use `model: 'sanity-sync'`
and a rule version as `promptHash`. A package bundle may carry a `note` per entity
(a match by slug alone, to be confirmed); the review shows it with the entity's ops. The live-update stream is
`/api/proposals/events?channel=<channel>` (`outlineId=` still accepted).

## Bundle shape

A bundle is one outline-absorption proposal, or one sync run's proposals
for a Sanity type. It carries a manifest +
per-entity payloads. Ops within an entity's payload are typed via a
discriminator.

### Bundle manifest

```jsonc
// proposals/bundles/<bundleId>/manifest.json
{
  "bundleId":    "bundle:linge-pulje-4:2026-04-29T14:00:00Z",
  "outlineId":   "linge-pulje-4",
  "outlineRev":  "<Sanity _rev at generation time>",
  "summary":     "Absorb Pulje 4 outline: 1 new Operation, 3 new Persons, 1 biography update on existing Person, archive the outline.",
  "createdAt":   "2026-04-29T14:00:00Z",
  "model":       "claude-opus-4-7",
  "promptHash":  "<sha first 12 of proposal-bundle.txt>",
  "entities": [
    { "entityId": "Operation:linge-pulje-4",  "status": "pending",  "opSummary": ["create", "5 outbound edges"] },
    { "entityId": "Person:anderssen-erik",    "status": "pending",  "opSummary": ["create", "1 outbound edge"] },
    { "entityId": "Person:warberg-jan",       "status": "pending",  "opSummary": ["modify biography section"] },
    { "entityId": "Outline:linge-pulje-4",    "status": "pending",  "opSummary": ["archive (auto, derived from acceptance state)"] }
  ]
}
```

Each entity carries one of: `pending | accepted | denied | drifted`.
`drifted` is set when an op's `expectedSha` no longer matches Neo4j and
the live state has moved past what the op assumed; the entity is
filtered from the review UI and recoverable in `bundles/<bundleId>/drifted/`.
In what is built (#185), accept sets it when it refuses an entity for a reason that will not go away (the entity exists, a
property or description changed) and records why in the entity's `refusal`; see «Status» above.

### Per-entity payload

```jsonc
// proposals/bundles/<bundleId>/entity/<entityId>.json
{
  "entityId":   "Operation:linge-pulje-4",
  "ops": [
    {
      "op":     "create-entity",
      "kind":   "Operation",
      "slug":   "linge-pulje-4",
      "props":  { "canonicalName": "Linge Pulje 4", "startDate": "1942-03", "endDate": "1942-05", ... },
      "edges":  [
        { "type": "ORCHESTRATED_BY", "to": "Organization:soe", "props": {} },
        { "type": "PART_OF",         "to": "Operation:linge-training-programme", "props": {} }
      ]
    }
  ],
  "derivedFrom": { "outlineId": "linge-pulje-4", "sectionPath": "overview", "outlineRev": "..." },
  "source":      "claude:outline:linge-pulje-4:overview",
  "generatedAt": "2026-04-29T14:00:00Z"
}
```

### Op vocabulary (discriminated by `op`)

```jsonc
// Create a new entity, optionally with outbound edges in one shot.
{
  "op":    "create-entity",
  "kind":  "Person | Unit | Operation | Incident | Station | Transport | Location | Outline | Organization | Article | EquipmentType | Source",
  "slug":  "<entity slug>",
  "props": { /* scalar properties from the kind's SCHEMA.md spec */ },
  "edges": [
    { "type": "<EDGE_TYPE>", "to": "<targetEntityId>", "props": { /* edge metadata */ } }
  ]
}

// Replace the whole text of one Description of an entity, or create it (expectedSha is empty then).
// expectedSha is the stableSha of the live blocks as a value (not of the JSON string), compared at accept like
// a set-props `from`: a mismatch refuses the entity as drift («description <order>»). The replaced text is
// kept whole in previousValue, with previousKind: 'description' (a modify-block keeps the one block, 'block').
{
  "op":          "set-description",
  "order":       1,
  "expectedSha": "<sha of the live description of that order, or empty when there is none>",
  "content":     "[{\"_type\":\"block\", …}]"          // a JSON string of blocks
}

// Modify one PT block on an existing entity. Carries expectedSha for drift detection.
{
  "op":          "modify-block",
  "blockPath":   "section.biography.block.k7f3",
  "expectedSha": "<sha of current block at generation time>",
  "newValue":    { /* PT block JSON, _type: "block", children: [...] */ }
}
// A box (`infoBox`) or a table (`table`) in a description is ONE block: the same op replaces it whole, `newValue` is the
// whole container and `expectedSha` the sha of all of it. There is no path to a block inside a cell. Ingest checks the
// tree (docs/BUNDLE-FORMAT.md, «Containers»).

// Add an edge to/from an existing entity (when not part of a create-entity op).
{
  "op":    "add-edge",
  "type":  "MEMBER_OF",
  "from":  "Person:anderssen-erik",
  "to":    "Unit:kompani-linge",
  "props": { "role": "operative", "startDate": "1942-05" }
}

// Remove an edge.
{
  "op":   "remove-edge",
  "type": "MEMBER_OF",
  "from": "Person:warberg-jan",
  "to":   "Unit:linge-pulje-3"   // wrong cohort attribution being corrected
}

// Delete an entity (rare in v1; mostly used for near-duplicate merges).
{
  "op": "delete-entity"
  // entityId on the payload identifies which entity is being deleted
}

// Archive an outline. v1 derives this automatically from acceptance state,
// but the op is reified so the bundle is self-describing.
{
  "op":     "obsolete-outline",
  "reason": "fully absorbed into the operation node and 3 person nodes"
}

// Scalar properties on the payload's entity (sync bundles). `to: null`
// removes the property. At accept, each `from` is compared with the live
// value; a mismatch refuses the entity as drift (`driftedProps`) instead
// of overwriting a newer edit. slug / sanityId / id are not settable.
{
  "op":    "set-props",
  "props": { "codeName": { "from": "AM 468 Reeve", "to": "AM 468 BRIDLE XV 2 Reeve" },
             "date":     { "from": "1945-03-24",   "to": "1945-03-25" } }
}

// Operation ↔ Incident, via functions/_lib/event-kind.ts. Applied after
// every other op of the entity (they match it by its current label).
// Demotion drops ORCHESTRATED_BY and unit participation — the op summary
// says so.
{
  "op": "set-kind",
  "to": "Incident"
}
```

Edge endpoints (`add-edge` / `remove-edge` `from`/`to`, `create-entity`
`edges[].to`) are `<Kind>:<slug>`, or `Source:<id>` — Sources are keyed by
`id`, which may contain colons (`Source:img:sanity:image-…`).
`functions/_lib/entity-ref.ts`.

Per-entity payloads can mix multiple ops — e.g. an existing Person can
have both `modify-block` and `add-edge` ops in the same bundle. Apply
order within an entity is op-array order; cross-entity apply order
respects the dependency graph (referenced targets created before
referrers).

## Controller-view preview

The diff panel does not implement bespoke render code per entity kind.
It reuses the existing detail components by **swapping the data
composable** they consume.

### How it works

Every detail page consumes a per-kind data composable:
- `usePersonData(slug)`   → `PersonDetail.vue`
- `useUnitData(slug)`     → `DistrictDetail.vue`  (Unit kind)
- `useOrganizationData(slug)` → `OrganizationDetail.vue`
- `useStationData(slug)`  → `StationDetail.vue`
- `useTransportData(slug)` → `TransportDetail.vue`
- `useIncidentData(slug)` → `EventDetail.vue`     (after composable extraction — see Build phases)
- `useOutlineData(slug)`  → `OutlineDetail.vue`   (after composable extraction)

The proposal-preview composable returns the same reactive shape as the
matching live composable, plus a `_proposal` sidecar:

```ts
useProposalEntityData(bundleId: string, entityId: string)
  → { /* same shape as the kind's live composable */
      _proposal: {
        bundleId,
        status: 'pending' | 'accepted' | 'denied' | 'drifted',
        ops:    BundleOp[],          // the entity's payload ops
        conflicts?: { blockPath, currentSha, expectedSha }[]   // populated when drift is detected
      }
    }
```

Detail components ignore `_proposal` and render against the merged data
(live + pending overlay) — they don't need to know they're in
preview mode. A small **proposal-review wrapper** consumes `_proposal`
to render the chrome (status badge, accept/deny buttons, conflict
warnings, navigation crumbs).

### Merge logic (`useProposalEntityData` internals)

For each op in the entity's payload:

| Op                  | Effect on returned shape                                                                |
|---------------------|------------------------------------------------------------------------------------------|
| `create-entity`     | Start from empty state, populate `props` + outbound `edges` from the op.                 |
| `modify-block`      | Start from live Neo4j state, replace the matched block in the relevant `Description`.    |
| `add-edge`          | Append to outbound edges array, tag `pendingFromBundle: <bundleId>`.                     |
| `remove-edge`       | Filter from outbound edges, tag the matching live edge as `pendingRemoval: true`.        |
| `delete-entity`     | Return live state with `pendingDelete: true`.                                            |
| `obsolete-outline`  | (only on the outline entity) return live state with `pendingArchive: true`.              |
| `set-props`         | Live state with the new values (event preview: name and date).                           |
| `set-kind`          | Live state shown as the new kind.                                                        |

For every edge in the merged result, resolve the target against the
live graph + the bundle's other entity creations:

```ts
edge.targetExists       = true   // the target is in live Neo4j
edge.pendingFromBundle  = bundleId         // the target is being created elsewhere in this bundle
edge.targetExists       = false  // ghost — render with dashed-border + desaturated chip styling
```

### Events

The event preview (`useProposalEventData`, merge in `eventPreviewLinks.ts`) is read-only and shows every link as it
would be after an accept. It reads the previewed entry and the bundle's other pending entries, because people and a
parent operation own their links to an event. A proposed link is marked «Foreslått», one to be removed «Vil fjernes»;
a target the bundle creates is «Opprettes i forslaget», one found nowhere «Finnes ikke», and neither is clickable.
Crew is shown as it is: a bundle cannot change it.

### Navigation

Ghost edges render as clickable chips that route to
`/proposals/<bundleId>/preview/<targetEntityId>` — same router-view,
the composable swap kicks in for the target. Jan can browse the
bundle's pending world by following ghost links from one entity to
another, never leaving proposal-preview mode until he accepts/denies.

### Why this works

- **No new components per kind.** The detail pages already exist; they
  render whatever their composable returns. Preview is a controller
  swap, not a parallel UI tree.
- **Modifications layer cleanly.** A `modify-block` proposal on an
  existing Person renders that Person's full live page with the
  proposed block in situ — Jan sees the change in context, not
  isolated.
- **Cross-entity coherence is implicit.** If Person A has an
  `add-edge` to created-but-not-yet-accepted Person B, A's preview
  shows the edge as ghost. Click it → land in B's preview. Accept B,
  then A's preview re-renders with the edge live. A cannot be accepted
  before B: see *Missing link ends* under *Accept*.

### Edge-crossing policy

When some entities in a bundle are accepted and others denied, edges
crossing the boundary become orphan. Three policies were considered:

1. **Drop silently** (lossy, hides intent).
2. **Visually flag in preview, allow accept** (lean — Jan sees what
   he loses, retains agency).
3. **Block accept until all crossing entities are decided** (annoying
   for Jan, slows review).

We use **(2)**. When an op references a denied target, the preview
renders the affected edge with a "this edge will be dropped if you
accept (target was denied: <reason>)" inline note. Jan can deny this
entity too, undeny the target, or proceed knowing the edge is lost.
History log records the dropped edge as an event so it's recoverable.

### Cross-entity coherence — when both endpoints are existing

For an `add-edge` between two existing entities (e.g. existing Person
+ existing Unit), the edge appears in the merged view of **both**
endpoints. The bundle is the source of truth; both preview composables
read from it. Accepting from either endpoint flips the bundle's state
and updates both previews via SSE.

## SHA + drift logic

Each proposal pins to the **current Neo4j value's** content hash at
generation time (`expectedSha`). On every read, the Worker recomputes the
hash from live Neo4j and compares:

- **match** → proposal still applicable → return to UI
- **mismatch** → silently filter out (Jan never sees it); move the file
  into `drifted/` so it's recoverable rather than lost

Hashing rules:
- PT blocks: `sha256(JSON.stringify(block))` with stable key ordering —
  hash per block, never per whole section, so fine-grained edits don't
  nuke unrelated proposals

## Concurrency — R2 conditional writes

R2 implements S3-style conditional headers. We use them on every mutation
of shared files to defeat two-tab races:

- `If-Match: <etag>` on PUT → only writes if current etag matches; 412
  otherwise. Used on the `by-outline` / `by-source` `index.json` files (the entity records are one object each, #273).
- `If-None-Match: *` on PUT → create-only. Used when writing to
  `accepted/<ts>-…json`, `denied/<ts>-…json`, `drifted/<ts>-…json`, and
  history-log entries.

Records that several editors can write (comments, events, the list's row) do not use a shared
file with `If-Match` at all: they are one object per record, see «Review records».

Per-block proposal files are single-writer per accept (gated by
the manifest's etag), so no conditional header on the block file itself.
Etag is the MD5 of the object content for normal (non-multipart) PUTs, so
it naturally functions as a content-hash check.

## Denied-proposal corpus

A flat per-kind index of every denial across all entities, sharded by
entity kind:

```
denied-corpus/Person.json
denied-corpus/Unit.json
denied-corpus/Operation.json
…
```

Each entry is denormalized from the per-entity `denied/<ts>-<blockPath>.json`
file so consumers don't have to walk the whole `proposals/` tree:

```jsonc
{
  "deniedAt":       "2026-04-28T14:00:00Z",
  "entityId":       "person-warberg-jan",
  "kind":           "Person",
  "blockPath":      "section.biography.block.k7f3",
  "newValue":       { /* PT block JSON that was proposed */ },
  "newValueSha":    "<sha of newValue>",
  "suppressionSig": "<sha256(blockPath + ':' + newValueSha)>",
  "reason":         "Jan considers this anachronistic",
  "source":         "claude:outline:soe-agent:training",
  "outlineId":      "soe-agent",
  "model":          "claude-opus-4-7",
  "ref":            "proposals/person-warberg-jan/denied/2026-04-28T140000Z-section.biography.block.k7f3.json"
}
```

The corpus has two consumers:

**1. Suppression on re-runs.** The generator (Sanity-side) and the bot
(outline-side) both consult the corpus before emitting a proposal:

> Before writing a proposal for `(entityId, blockPath, newValue)`, check
> `denied-corpus/<kind>.json` for any prior denial whose
> `(blockPath, newValueSha)` signature matches **for this entityId**.
> If found, **skip** — do not regenerate.

Per-entity matching for suppression — different entities can legitimately
need similar content. Skipping by `(blockPath, newValueSha)` globally
would suppress valid proposals for other people just because Jan denied
the same text once.

**2. Learning corpus for the bot.** When constructing a prompt, the bot
includes the top-N most relevant denials from `denied-corpus/<kind>.json`
as few-shot negative examples ("Jan rejected these recent proposals for
similar entities; don't repeat the same patterns"). Relevance ranking is
out of scope for v1 — start with "most recent N for this kind + outline,"
revise once we see what Jan rejects.

### Corpus maintenance

- The Deny endpoint appends to `denied-corpus/<kind>.json` (with `If-Match`
  on the etag) as part of its side-effect chain — see Accept / Deny /
  Revert API contract.
- Idempotent on `(deniedAt, entityId, blockPath)` — a retry that finds
  the same key in the corpus overwrites with the same content; no
  duplication.
- Append-only: corpus entries are never deleted. If Jan later wants to
  withdraw a denial, the right move is to manually re-request the
  proposal (a fresh proposal supersedes the old denial's suppression
  because `newValueSha` will differ on regenerated content).
- Sharding by kind keeps each file small enough to read+rewrite in one
  Worker request even at thousands of denials. If a single kind ever
  outgrows that, shard further by month inside the kind.

Accepted entries are *not* added to the corpus — re-generating an
already-accepted proposal would just no-op at apply time (the new value
already matches Neo4j, so no diff exists to propose).

## Apply atomicity

Accepting an entity within a bundle applies all of that entity's ops in
**one Neo4j transaction**. Partial application is forbidden — either
the entity is fully created/modified with all its outbound edges (those
whose targets exist or are pending in the same bundle), or nothing is
written and the accept fails.

Edges to denied targets are **dropped at apply time**, recorded in the
history log as `{kind: "edge-dropped", reason: "target denied"}` so
the loss is auditable. Jan saw the warning in the preview before
accepting; he chose to proceed.

R2 mutations bracket the Neo4j transaction:

1. **Intent lock** — write `accepted/<entityId>-<ts>.json` with
   `If-None-Match: *`. Acts as a uniqueness guard against double-accept
   races.
2. **Apply** — single Neo4j transaction:
   - For `create-entity`: `CREATE (e:<Kind> {...})` + outbound `CREATE` edges
   - For `modify-block`: locate Description, replace block by `_key`, stamp `previous*`
   - For `add-edge` / `remove-edge`: the obvious mutations
   - For `delete-entity`: `DETACH DELETE` (with confirmation guard), after deleting what the entity owns: its Descriptions and Names and the relation notes about it (`docs/SCHEMA.md`, Description rules; #187)
   - For `obsolete-outline`: set `archivedAt` + `archivedReason` properties
3. **Cleanup** — patch `bundles/<bundleId>/manifest.json` with
   `If-Match` to flip the entity's status to `accepted`. Append to
   `history/<entityId>/<ts>-apply.json`. Set `status` on
   `by-entity/<entityId>/<bundleId>.json` and update `by-outline/<outlineId>/index.json`.
4. **Auto-archive check** — if every entity in the bundle that
   derives from the bundle's outline is now non-pending, and the
   bundle includes an `obsolete-outline` op (or all derived entities
   are accepted), apply the outline archival as a final transaction.

**Failure recovery.** If Neo4j fails mid-transaction, the transaction
rolls back; the `accepted/` intent file is leftover, but a janitor pass
on read sees `accepted/` exists with no manifest update and can either
retry the apply (idempotent — most ops are MERGE-safe) or delete the
stale intent.

## Accept / Deny / Revert — API contract

Routes are entity-scoped within a bundle. Auth is the existing admin
session that gates `/api/admin/*`. No additional gating beyond that —
these routes are not public.

### List + count for one entity

```
GET /api/admin/<kind>/<slug>/proposals             — full pending bundles for this entity
GET /api/admin/<kind>/<slug>/proposals?count=true  — just the marker-badge count
```

Lists `proposals/by-entity/<entityId>/` with the custom metadata (see «Entity
records»). `?count=true` returns just `{ pendingCount: <n> }` from the
`pending` records, with no body read. The full form fetches each pending
bundle's manifest + this entity's payload, and also returns `otherBundles`:
the records in any other state, with status, date and what they change.

### List a bundle

```
GET /api/admin/proposals/<bundleId>                — bundle manifest + every entity payload
```

Used by the bundle review page. Returns the manifest plus every
per-entity payload inline (small enough — typical bundle has 1-30
entities). The proposal-preview composable consumes this.

### Accept (one entity within a bundle)

```
POST /api/admin/proposals/<bundleId>/<entityId>/accept
```

**Request body:**
```jsonc
{
  "message":     "matches the AIR 27 entry",                              // optional
  "expectedShas": { "section.biography.block.k7f3": "<sha Jan saw>" }     // for modify-block ops only
}
```

`expectedShas` is keyed by `blockPath` for every `modify-block` op in
the entity's payload. Drift on any single one fails the whole accept
with 409.

**Side-effects, in order (see Apply atomicity):**

1. Read the entity's payload. If status is not `pending`, **409** — already decided.
2. For each `modify-block` op: recompute current Neo4j SHA for that
   block. Mismatch with `expectedShas[blockPath]` → **409 Conflict**
   with the drifted block paths in the response body.
3. Write `bundles/<bundleId>/accepted/<entityId>-<ts>.json` with
   `If-None-Match: *` (intent lock; double-accept races fail here).
4. Apply ops as one Neo4j transaction (see Apply atomicity).
   Edges to denied targets are dropped, recorded in history.
5. Append `history/<entityId>/<ts>-apply.json` with the transaction summary.
6. Patch `bundles/<bundleId>/manifest.json` with `If-Match` to flip
   the entity's status to `accepted`. Retry on 412 (max 3).
7. Set `status: accepted` on `proposals/by-entity/<entityId>/<bundleId>.json`,
   and patch `proposals/by-outline/<outlineId>/index.json` to remove the
   bundle reference if no entities in this bundle are still pending.
8. **Auto-archive check** — if every other entity in the bundle is
   non-pending and the bundle includes an `obsolete-outline` op (or
   all derived entities are accepted), apply the outline archival as
   a final transaction and patch `Outline:<id>` to `archivedAt = now`.
9. Push SSE event `proposal-accepted` to subscribers of the relevant
   entity stream(s).

**200 response:** `{ bundleId, entityId, status: 'accepted', remainingPending: <n>, bundleClosed: <bool>, outlineArchived: <bool> }`.

**Error responses:**
- `409 Conflict` (drift) — body `{ kind: "drift", driftedBlocks: [{ blockPath, expectedSha, actualSha, currentValue }] }`
- `409 Conflict` (already decided) — body `{ kind: "already-decided", currentStatus }`
- `404 Not Found` — bundle or entity not found.
- `412 Precondition Failed` — manifest patch raced. Surface as
  transient.
- `401 Unauthorized`.

#### Missing link ends

A link is written only between two nodes that are there. Accept refuses an entity that would add a link
(`add-edge`, or an edge of `create-entity`) with a missing end, before anything is applied: `409`
`{kind: "missing-targets", links}`, a `refused` event, and the entity stays pending. «Godkjenn alle» reports it as
failed and goes on. The entity the payload itself creates counts as there. If the end will never exist (denied, or
a wrong name), the entity can only be denied and sent again corrected. For the same reason two new entities that
each link to the other cannot be accepted.

### Deny (one entity within a bundle)

```
POST /api/admin/proposals/<bundleId>/<entityId>/deny
```

**Request body:**
```jsonc
{
  "reason": "Jan's reasoning — free-form, multiline. Why was this proposal wrong? What did the bot misunderstand? What source contradicts it?"
}
```

`reason` is **mandatory**, free-form, multiline. This is the
load-bearing input to the denied-proposal corpus and the
denial-analysis pipeline.

**UX expectations (admin):**
- Free-form multiline textarea.
- Placeholder copy nudges substance.
- Norwegian or English — corpus stores verbatim.
- Server rejects empty / whitespace-only / single-character reasons.

**Side-effects, in order:**

1. If status is not `pending`, **409**.
2. Validate `reason` is non-trivial → 400 otherwise.
3. Write `bundles/<bundleId>/denied/<entityId>-<ts>.json` with
   `If-None-Match: *`.
4. Append to `denied-corpus/<kind>.json` with `If-Match` (retry max 3).
5. Append `history/<entityId>/<ts>-deny.json`. No Neo4j writes.
6. Patch `bundles/<bundleId>/manifest.json` with `If-Match` to flip
   the entity's status to `denied`.
7. Set `status: denied` on `proposals/by-entity/<entityId>/<bundleId>.json`.
8. **If `reason.length >= 40`**, fire-and-forget create a
   `bot-deny-analysis` GitHub issue. Failures here do not fail the
   request.
9. Push SSE event `proposal-denied` to subscribers.

**200 response:** `{ bundleId, entityId, status: 'denied', remainingPending: <n>, bundleClosed: <bool> }`.

**Error responses:** same shape as accept, plus:
- `400 Bad Request` — `reason` missing / empty / trivial.

### Revert (one block on a live entity)

```
POST /api/admin/<kind>/<slug>/proposals/revert
```

**Request body:**
```jsonc
{ "blockPath": "section.biography.block.k7f3" }
```

Independent of the bundle flow — undoes the most recent write to a
block on a live entity by swapping `previousValue` back in. Used for
the "↶ Revert to <previousSource> from <previousAt>" affordance that
appears whenever a block has non-null `previousValue` (regardless of
whether the prior write was an import, an accepted proposal, or a
manual edit).

**Side-effects, in order:**

1. Read the block from Neo4j. If `previousValue` is null, **400**.
2. Swap: `content = previousValue`, set `previousValue = <prior content>`, set `previousAt = now`, set `previousSource = "revert"`. (One step back stays the contract.)
3. Append `history/<entityId>/<ts>-revert.json`.
4. Push SSE event `proposal-reverted` to subscribers.

**200 response:**
```jsonc
{ "blockPath": "...", "currentValue": { /* now-live (prior) */ }, "previousValue": { /* now-prior (was-current) */ } }
```

**Error responses:**
- `400 Bad Request` — no prior value.
- `401 Unauthorized`.

### Bot ingest (separate auth, separate route)

```
POST /api/proposals/ingest
```

Used by the bot-task GitHub Action only; HMAC-authed via
`X-Hub-Signature-256: sha256=<hmac(BOT_INGEST_SECRET, body)>`. Not
admin-session-gated.

**Request body:** the bundle as defined in **Bundle shape** — manifest
+ per-entity payloads. Plus `{ issueNumber }` for the close-back step.

**Side-effects:**

1. Verify HMAC; on mismatch, **401**.
2. Validate bundle shape: every entity in `manifest.entities` has a
   matching `entity/<entityId>.json` payload, every op type-checks
   against its discriminator, edge targets resolve to either live
   entities or other entities being created in the same bundle. On
   fail, **400** with details.
3. Compute current Neo4j SHA for every `modify-block` op → set as
   `expectedSha` on the op (overwriting whatever the bot sent — Neo4j
   is the source of truth).
4. Write `bundles/<bundleId>/manifest.json` and every
   `bundles/<bundleId>/entity/<entityId>.json`. Overwrite policy:
   bundleId is timestamped so collisions don't happen except on
   intentional re-runs (fresh bot output for the same outline →
   different timestamp → different bundleId).
5. Write `proposals/by-entity/<entityId>/<bundleId>.json` for each entity
   in the bundle, as `pending`, with the summary of its ops in the metadata.
6. Update `proposals/by-outline/<outlineId>/index.json`.
7. Comment on issue with bundle URL + admin review URL via GitHub REST.
8. Close issue.
9. Push SSE event `bundle-created` to subscribers of every affected
   entity.

**200 response:** `{ bundleId, entityCount }`.

## Generation pipeline (outline-driven, GitHub-Action-mediated)

When Jan creates or attaches an outline to an entity, generation runs
out-of-band via GitHub. Workers can't comfortably run minute-scale Claude
calls; Actions can.

```
Cloudflare Function — POST /api/proposals/request
   ▼  creates GitHub issue (same repo, label: bot-task)
GitHub Issue (body = JSON request context)
   ▼  triggers
GitHub Action — on issue.opened with label bot-task
   - reads issue body
   - fetches entity context from Cloudflare read endpoint
   - runs Claude with outline section + guidance + entity context
   - HMAC-signed POST result back to Cloudflare
Cloudflare Function — POST /api/proposals/ingest
   - verifies HMAC
   - writes proposal to R2 in standard layout
   - comments on issue with R2 path + Jan's review URL
   - closes issue
   ▼
Standard proposal flow takes over (marker badge → Jan reviews → accept/deny)
```

Why this shape:
- **Workflow YAML *is* the prompt template.** Every prompt change is a PR
  diff with a SHA; no "what version of the prompt produced this?" mystery.
- **Issues are the natural retry surface.** Malformed Claude output =
  failed Action = open issue with logs; re-run = re-trigger.
- **GitHub provides the durable queue + audit log for free.** No
  Cloudflare Queues, no D1 job table.

### Pipeline components

**`functions/api/proposals/request.ts`** (Cloudflare)
- POST `{entityId, outlineId, sectionPath, kind}`
- Creates issue via GitHub REST `POST /repos/<owner>/milorg/issues`
- Title format (Benny-readable, English):
  `bot-task: <kind> <entityId> / outline <outlineId> §<sectionPath>`
- Labels: `bot-task`, `outline:<outlineId>`, `kind:<Person|Unit|…>`
- Body: pretty-printed JSON of the request

**`.github/workflows/bot-task.yml`** (Action)
```yaml
on:
  issues:
    types: [opened, labeled]
concurrency:
  group: claude-bot
  cancel-in-progress: false   # serialize through Claude, no parallel rate-limit hits
jobs:
  generate:
    if: contains(github.event.issue.labels.*.name, 'bot-task')
    steps:
      - parse issue body
      - fetch entity context from Cloudflare GET /api/entity/<id>/context
      - run Claude (claude-code-action or anthropic SDK step)
      - POST result to Cloudflare /api/proposals/ingest with HMAC header
```

**`functions/api/entity/[kind]/[slug]/context.ts`** (Cloudflare)
- GET `/api/entity/<kind>/<slug>/context`
- Auth: `Authorization: Bearer ${BOT_INGEST_SECRET}` (constant-time
  compare; same secret as the ingest HMAC — one rotation point).
- For `kind=Outline`, returns `{ kind, outline, referencedEntities }`:
  - `outline` — core props, descriptions with per-block `sha` (matches
    what the accept-time drift check recomputes via `stableSha`),
    plus `mentions: string[]` of `<Kind>:<slug>` ids targeted by
    `MENTIONS` edges.
  - `referencedEntities` — for every mention, the same `EntityContext`
    shape (props + descriptions+shas + outbound edges restricted to
    nodes carrying a slug + an entity-kind label). The bot uses this
    to decide `create-entity` vs `modify-block`, pick `expectedSha`,
    and resolve edge targets without inventing slugs.
- For other kinds: returns `{ kind, entity }` with the same per-entity
  shape (used for spot-checks; not part of the bot path today).

**`functions/api/proposals/ingest.ts`** (Cloudflare)
- POST `{entityId, blockPath, newValue, derivedFrom, model, generatedAt, promptHash}`
- Verifies `X-Hub-Signature-256: sha256=<hmac(secret, body)>`
- Writes per-block proposal file + updates `index.json`
- Comments on issue with R2 path
- Closes issue via GitHub REST

**Webhook auth.** Shared secret stored in GitHub Secrets +
Cloudflare env (`BOT_INGEST_SECRET`). HMAC-SHA256 over the raw request
body in `X-Hub-Signature-256`. Cheap, good enough for v1; OIDC later if
rotation becomes painful.

**Audience.** Bot-task issues are Benny-only operational noise. Jan never
sees them — he stays in the admin UI and only encounters the resulting
proposal markers. Issue titles and labels stay in English; no Norwegian
needed.

### Weekly archiver

**`.github/workflows/bot-task-archive.yml`** — weekly cron

```
1. gh issue list --label bot-task --state closed --json number,title,body,labels,createdAt,closedAt,comments
2. for each issue:
     - serialize to bot-history/<YYYY>/<MM>/<issueNumber>.json
       (body, comments, labels, timestamps, linked R2 proposal path)
     - PUT to R2 with If-None-Match: *  (never overwrite the archive)
     - on 412, the issue was already archived in a prior run → proceed to delete
     - GraphQL deleteIssue mutation
3. log summary
```

Deletion uses the GraphQL `deleteIssue` mutation (REST has no equivalent).
Requires repo admin scope on the workflow token — fine since it's Benny's
repo. The R2 archive is the durable record; GitHub is just the live queue.

### Idempotency boundaries

- Two `request` calls for the same `(entityId, outlineId, sectionPath)`
  → ingest is keyed by `<entityId>/<blockPath>`; second writer overwrites
  the first proposal file (newest wins). De-dupe at request time by
  checking for existing open issues with matching labels if the wasted
  Claude call matters.
- `ingest` POSTed twice → idempotent: same R2 path, same content.
- Archiver crash between R2 PUT and GraphQL delete → next run's
  `If-None-Match: *` returns 412, archiver detects "already archived"
  branch and proceeds to delete only.

## Run records (#338)

Every run that absorbs an outline writes one record, `proposals/runs/<runId>.json` (`runId` = `run:<outlineId>:<isoTimestamp>`), whether it
succeeded, was skipped or failed. The bot posts it to `POST /api/proposals/runs`, signed like ingest, as the last step
of `bot-task.yml` and from the local runner (`scripts/bot/run-record.ts`).

The local runner's resolve jobs, which create one missing entity, are not recorded.

The record holds the outline and its revision, the model asked for and the model that ran, the prompt (file, hash,
rendered text) and the variables it was rendered from, what Claude wrote, the tokens and cost Claude Code reported,
start and end time, the issue and the Actions run (`functions/_lib/analysis-run.ts`). The graph-model snapshot
(`modelVersion`) is empty until #339.

The model is named once, in `scripts/bot/model.txt`.

Admins see the runs at `/admin/proposals/runs` (`GET /api/admin/proposals/runs`): one row per outline with its latest
run and its number of runs. `/admin/proposals/runs/<slug>` (`?outline=<slug>`) lists all runs of one.
Runs from before a rename are shown under the outline's present slug (its `SlugAlias`); the records are not rewritten. The row is kept in the
record's custom metadata, so the list reads no record.

**Replay.** `npm run analysis:replay -- <runId>` prints the recorded prompt. With `--run` it also runs Claude on it
locally and leaves what it wrote in a new temporary folder; nothing is sent to the site. It reads the record with
`GET /api/proposals/runs?id=<runId>` (bearer `BOT_INGEST_SECRET`) from the site `PROPOSAL_INGEST_URL` points at, so
`.env` decides between the local and the production site. `MODEL_ID` replays with another model.

## Denial-analysis pipeline

Every substantive denial fires off a second GitHub issue (label
`bot-deny-analysis`) that runs Claude in analysis mode — turning Jan's
free-form reasoning into a structured insight that future generation
runs can read back as negative examples and rolled-up rules.

```
Deny endpoint side-effect 9
   ▼  creates GitHub issue (label: bot-deny-analysis)
GitHub Issue
   body: { proposal, jansReason, similarPriorDenials, sourceContext }
   ▼  triggers
GitHub Action — on issue.opened with label bot-deny-analysis
   - parses issue body
   - fetches recent denials for this kind+outline from denied-corpus
   - runs Claude with analysis prompt
   - HMAC-signed POST to Cloudflare
Cloudflare Function — POST /api/proposals/denial-analysis/ingest
   - verifies HMAC
   - writes denial-analyses/<kind>/<entityId>/<ts>-<blockPath>.json
   - patches matching denied-corpus/<kind>.json entry (adds analysisRef + summary fields)
   - comments on issue, closes it
```

Same concurrency-gate, weekly-archiver, and HMAC-auth conventions as the
main generation pipeline (`bot-task` and `bot-deny-analysis` issues
serialize through the same `claude-bot` group so they don't compete for
rate-limit budget).

### Analysis output shape

```jsonc
{
  "summary":         "Bot conflated the Linge instructor course with student attendance",
  "rootCause":       "entity-confusion",
  "signalMissed":    "Source attributes 'Pulje 4 instructor' to subject; bot read it as 'Pulje 4 student'",
  "recommendation":  "When source explicitly tags 'instructor' role on a course attendance, do not generate biographical text framing the subject as a student of that course",
  "confidence":      "high",
  "model":           "claude-opus-4-7",
  "analyzedAt":      "2026-04-28T14:00:00Z"
}
```

`rootCause` controlled vocabulary (extensible):
`source-misread | temporal-error | entity-confusion | over-inference | style-mismatch | hallucination | scope-creep`.

`confidence` ∈ `high | medium | low` — lets future readers (and any rule
rollup) weight the analysis appropriately. Low-confidence analyses still
get stored but shouldn't be treated as load-bearing input.

### Analysis trigger gate

Per-denial, **conditional on `reason.length >= 40` characters**.
Trivial denials ("typo", "no") skip analysis — the value of fresh
analysis is highest when Jan's reasoning is substantive enough to
generalize from.

The gate is server-side, not UX-side; the deny form has no "skip
analysis" toggle in v1. If the gate proves too aggressive (Jan writes
short-but-meaningful reasons), lower the threshold.

### Consumption — corpus enrichment

When the analysis lands, the corresponding `denied-corpus/<kind>.json`
entry is patched in place to add:

```jsonc
{
  …existing entry fields…,
  "analysisRef":          "denial-analyses/Person/person-warberg-jan/2026-04-28T140000Z-section.biography.block.k7f3.json",
  "analysisSummary":      "Bot conflated the Linge instructor course with student attendance",
  "analysisRootCause":    "entity-confusion",
  "analysisRecommendation": "When source explicitly tags 'instructor' role on a course attendance, do not generate biographical text framing the subject as a student of that course",
  "analysisConfidence":   "high"
}
```

The analysis is denormalized into the corpus so the generator/bot don't
have to fetch a second file per denial when constructing prompts.
`analysisRef` is the canonical full-detail pointer.

### Consumption — learned-rules rollup (deferred to v2)

Periodically (monthly initially, manually-triggered) a workflow rolls
`denial-analyses/<kind>/` recommendations into a small set of stable
rules per kind, written to `.claude/learned-rules/<kind>.md` **in the
repo** (not R2):

- Repo-side keeps the rules version-controlled and reviewable as PRs —
  same logic as the workflow YAML being the prompt template.
- Manual override: Jan or Benny can directly edit
  `.claude/learned-rules/<kind>.md` to correct a wrongly-rolled-up rule
  or to add a hand-authored rule that no individual denial has yet
  triggered.
- The bot prepends `.claude/learned-rules/<kind>.md` to its system
  prompt for matching kinds.

Rollup logic is out of scope for v1 — start with raw few-shot from the
corpus and add the rollup once the corpus has enough entries for
clustering to produce meaningful groups (rule of thumb: ≥20 analyses per
kind).

### Analyses can be wrong

Because the analyzer is itself Claude reading Jan's prose, it can
misclassify or invent a recommendation Jan didn't intend. Treat
analyses as **advisory inputs to the next prompt**, never as enforced
constraints. Specifically:

- The bot's system prompt frames learned-rules as "patterns observed,
  not absolute rules" — content that contradicts a rule but is supported
  by sources is still allowed.
- Jan's deny on a future bot output is more authoritative than any
  prior analysis; if a rule is causing repeated denials, the rollup
  workflow flags it for manual review next time it runs.

## Realtime updates (SSE via Durable Object)

Per-entity Server-Sent Events stream so that multi-tab/multi-window
views of the same entity stay consistent without manual refresh, and so
bot-task and denial-analysis completions surface as toasts in real-time.

```
Admin UI (entity page) on mount:
   ▼ EventSource('/api/admin/<kind>/<slug>/events')
Cloudflare Function (the SSE endpoint, /api/admin/<kind>/<slug>/events)
   ▼ DO.fetch('/subscribe') — DO ID = idFromName(`${kind}:${slug}`)
Durable Object (one instance per entity slug)
   ▲ holds open response streams for this entity (hibernates between events)
   │
   │ pushed by:
   │
Cloudflare Functions (accept / deny / revert / ingest / denial-analysis ingest)
   ▼ on success: DO.fetch('/notify', { event, payload })
   ▼ DO writes "event: <type>\ndata: <json>\n\n" to every open stream
```

### Event vocabulary

| Event                | Payload                                                            | UI reaction                                                                       |
|----------------------|--------------------------------------------------------------------|-----------------------------------------------------------------------------------|
| `bundle-created`     | `{bundleId, outlineId, entityCount}`                               | Marker badge increments on every affected entity; bundle list views refresh        |
| `proposal-accepted`  | `{bundleId, entityId, by, message?, bundleClosed, outlineArchived}` | Multi-tab: entity card flips to accepted, marker badge decrements, live page refreshes |
| `proposal-denied`    | `{bundleId, entityId, by, reason, bundleClosed}`                   | Multi-tab: entity card flips to denied, marker badge decrements                    |
| `proposal-reverted`  | `{entityId, blockPath, by, previousSource}`                        | Block in editor refreshes to the reverted value; revert affordance disappears      |
| `analysis-ready`     | `{blockPath, summary, rootCause, confidence}`                      | Toast: "Analysis ready: <summary>" with link to view full denial-analysis         |
| `bot-task-failed`    | `{issueNumber, blockPath, errorSummary}`                           | Toast: link to GitHub issue with the failure log                                  |

### Why per-entity scoping

- Matches the access pattern: "same slug in multiple windows" is the
  exact scenario the user wants covered.
- DO instances scale linearly with entities being edited concurrently
  (one or two for single-admin today; still fine if more editors land).
- No cross-entity firehose to filter client-side, so payloads stay
  small.

### What's explicitly out of scope for v1

- **Cross-entity firehose** ("any new proposal anywhere"). List views
  and the home page rely on the existing on-load `proposals?count=true`
  fetch — navigating refreshes badges. Add a user-wide stream only if
  Jan starts complaining about stale list-view counts.
- **Presence** ("who else is editing this entity right now"). Needs
  bidirectional traffic — SSE is one-way, so revisit with WebSocket
  when soft-locking matters.
- **Manual polling fallback.** EventSource has auto-reconnect with
  exponential backoff built into the browser API. If the DO is
  unreachable the page degrades to no-realtime, but the existing
  on-load and on-route-change fetches keep it functional. Don't add a
  background 30-second poll unless the SSE proves unreliable in
  practice.

### DO + Function shape

**`functions/api/admin/[kind]/[slug]/events.ts`** — SSE endpoint
- Verifies admin session → 401 otherwise
- Forwards to the entity DO: `env.PROPOSAL_EVENTS.get(env.PROPOSAL_EVENTS.idFromName(`${kind}:${slug}`)).fetch('/subscribe', request)`
- DO responds with the `text/event-stream` response that the browser's
  EventSource consumes

**`PROPOSAL_EVENTS` Durable Object class**
- `fetch('/subscribe', req)` — opens a `ReadableStream`, holds the
  controller in its in-memory subscriber set, returns the SSE response.
  Uses Cloudflare's hibernating DO API so the DO can sleep between
  events.
- `fetch('/notify', req)` — JSON body `{event, payload}`. Writes
  `event: <event>\ndata: <JSON.stringify(payload)>\n\n` to every
  subscriber's controller. Drops controllers that error (closed tabs).
- No persistence on the DO — subscriber set is in-memory only. Events
  are not replayed on reconnect; the EventSource just resumes and the
  on-load fetch reconciles state.

Mutation endpoints (`accept`, `deny`, `revert`, `ingest`,
`denial-analysis/ingest`) all add a final fire-and-forget step:
`env.PROPOSAL_EVENTS.get(...).fetch('/notify', { method: 'POST', body: JSON.stringify({event, payload}) })`.
Failure to notify never fails the request — the mutation is already
durable in R2 + Neo4j; the SSE push is best-effort.

## Components to build

### 1. Sanity-side generator (`scripts/proposals/generate.ts`)

For Sanity-driven proposals (the non-outline path — when Sanity content
changes upstream), a local script Benny invokes:

- Reads Sanity (existing helpers in `src/composables/useLocationCache.ts`,
  `scripts/sync/`) and current Neo4j state
- Maps each Sanity entity to schema v1 PT shape (see
  `docs/NEO4J-MAPPING.md`)
- For each PT block, applies the drift 2×2:
  - untouched both sides → skip
  - upstream-only change → emit auto-propose proposal
  - local-only change → skip (leave Jan's edit alone)
  - both-sides changed → emit conflict proposal
- Skips blocks suppressed by `denied/` archive
- Writes per-block files + `index.json` to R2 directly (no GitHub round-trip
  — there's no Claude inference step here, just mechanical mapping)
- Idempotent: re-running with no Sanity changes produces no new files

Outline-driven proposals go through the GitHub Action pipeline above
instead.

### 2. Read endpoints

- `GET /api/admin/<kind>/<slug>/proposals` — open bundles touching this
  entity. Used by the marker-badge composable + entity-page proposal list.
- `GET /api/admin/proposals/<bundleId>` — full bundle (manifest + every
  per-entity payload). Used by the bundle review page and the
  proposal-preview composable.

Both admin-session-gated. v1 limitation: drift recomputation per
`modify-block` op is deferred until the Description+block lookup
helper exists. v1 returns proposals as-is; drift is detected at
accept time (409 with drifted block paths in the response).

### 3. Accept / Deny / Revert endpoints

Per the API contract above. The accept endpoint is the most complex —
it runs a single Neo4j transaction over all the entity's ops, drops
edges to denied targets, stamps `previous*` for `modify-block`, and
auto-archives the outline if the bundle is fully resolved. v1 covers
the `create-entity`, `modify-block`, and `add-edge` ops (the other
three op types — `remove-edge`, `delete-entity`, `obsolete-outline` —
arrive later as the bot's prompt expands to emit them).

### 4. `useProposalEntityData(bundleId, entityId)` composable

The polymorphic preview composable that:
- Fetches the bundle's manifest and the entity's payload
- Internally dispatches by entity kind to apply ops on top of the live
  per-kind composable's data (`usePersonData`, `useUnitData`, etc.)
- Returns the same reactive shape as the matching live composable,
  plus a `_proposal` sidecar carrying status + ops + conflicts
- Tags every edge with `targetExists` / `pendingFromBundle` for
  ghost-styling decisions in the view

### 5. Edge ghost-state styling

Existing edge components (chips, lists) get a `ghost` class binding
keyed on `!edge.targetExists`. Style: dashed border + desaturated
fill + click-through routes to
`/proposals/<bundleId>/preview/<targetEntityId>` instead of the live
detail page.

### 6. Composable extractions for kinds not yet controller-view clean

Per the audit:
- **`useIncidentData(slug)`** — lift the inline `authFetch` calls in
  `EventDetail.vue` into a composable mirroring the others. Required
  before the proposal-preview architecture works for Events / Incidents.
- **`useOutlineData(slug)`** — small composable returning one outline's
  body + edges; wraps `useLocationCache` for live reads, hits a
  per-outline endpoint when needed.

After these two, all 7 detail pages consume composables and the
preview architecture is universal across the entity kinds Jan touches.

Location remains without a standalone detail page; treat as deferred
until a real proposal needs to preview a Location.

### 7. Bundle review page + per-entity preview routes

- `/proposals` — list all open bundles
- `/proposals/<bundleId>` — bundle review page (manifest entity list +
  navigate-to-preview per entity)
- `/proposals/<bundleId>/preview/<entityId>` — render the entity's
  detail component with `useProposalEntityData` instead of the live
  composable. Wraps with proposal-review chrome (status badge,
  accept/deny buttons, conflict warnings)

### 8. Admin entry points (marker badges)

Marker-badge composable `useProposals(entityId)`:
- Fetches `/api/admin/<kind>/<slug>/proposals?count=true`
- Exposes `pendingCount` ref
- Subscribed to SSE stream for `bundle-created` / `proposal-accepted` /
  `proposal-denied` events to keep the badge live

Mounted on:
- `ItemCard` (list views, map markers)
- Detail page headers (each kind's detail page already has a header
  slot for status/badges)

### 9. Per-block revert affordance (independent of proposals)

Whenever a block has non-null `previousValue`, `SectionsEditor` renders
a small "↶ Revert to <previousSource> from <previousAt>" link. One
click → POST to `revert` → block returns to prior value, affordance
disappears. Independent of the bundle flow; works for blocks with no
associated proposal (e.g., reverting a manual edit Jan made by mistake).

### 10. Janitor (deferred, not v1)

A `scripts/proposals/sweep.ts` that:
- Finds `accepted/<entityId>-<ts>.json` entries with no corresponding
  manifest update (failed apply between intent-write and manifest patch)
  → retry the apply transaction (idempotent — most ops are MERGE-safe).
- Finds bundles in R2 with no remaining pending entities → close them
  + auto-archive outlines if applicable + remove from
  the `by-outline` index.
- Probably runs on a Cloudflare cron.

## Build phases

The phases assume the bundle model + entity-as-review-unit + preview
via composable swap. Sanity-drift use-cases (mostly-PT block updates
from upstream) still slot in at phase 8 as an alternate generator path
that emits single-op `modify-block` bundles.

1. **Provenance + revert plumbing in Neo4j.** Add `sanityId`,
   `sanityRev`, `sanityImportedAt`, `sanitySha` and `previous*`
   properties to the PT block shape. Wire history-log appending into
   existing admin write paths. No proposals yet — just make the
   plumbing exist and survive normal editing.

2. **Outline as first-class node + notebook view.** Import outlines as
   `:Outline` nodes per `docs/SCHEMA.md`. Add `/outline/<slug>` route,
   backlinks panel showing entities deriving from this outline.

3. **Bundle ingest + read endpoints, no UI yet.** Wire
   `functions/api/proposals/request.ts` (DONE), `bot-task.yml`
   workflow (DONE), `functions/api/proposals/ingest.ts` (DONE upgraded
   to bundle shape), `functions/api/admin/<kind>/<slug>/proposals.ts`
   read endpoint (DONE upgraded). End state: a bot-generated bundle
   lands in R2 and can be inspected via curl. Manual hand-verification.

4. **Composable extractions for non-controller-view pages.** Extract
   `useIncidentData(slug)` (lift inline fetches in `EventDetail.vue`)
   and `useOutlineData(slug)` (per-outline). After this, all 7 detail
   pages consume composables and the preview architecture is universal
   across kinds Jan edits.

5. **`useProposalEntityData` composable + edge ghost-state styling.**
   The polymorphic preview composable + the `ghost` class binding on
   edge components. End state: feed `useProposalEntityData(bundleId,
   entityId)` to a detail page programmatically and see it render the
   pending state with ghost edges.

6. **Bundle review page + per-entity preview routes + accept/deny.**
   `/proposals` list, `/proposals/<bundleId>` review page,
   `/proposals/<bundleId>/preview/<entityId>` route, accept/deny
   endpoints. End state: Jan can review and decide on real bot output.

7. **Marker badges everywhere + entity-context fetch endpoint for the
   bot.** Marker badges on ItemCards / map markers / detail page
   headers. `GET /api/entity/<kind>/<slug>/context` (✅ landed —
   `functions/api/entity/[kind]/[slug]/context.ts`) for the bot to
   fetch real entity context (replaces the workflow's stubbed
   placeholder). Now bot output quality jumps because Claude has the
   live entity state to ground its proposals.

8. **Sanity-side generator (single-op `modify-block` bundles).**
   `scripts/proposals/generate.ts` for the Sanity-drift use case —
   emits one-op bundles (no Claude inference). Uses the same R2
   layout + accept/deny pipeline. Skips blocks suppressed by the
   denied corpus.

9. **Denied-proposal corpus + suppression on re-run.** Deny endpoint
   writes the corpus shard. Sanity-side generator + bot prompt both
   consult it before emitting. Bot prompt includes top-N similar
   denials as few-shot negative examples.

10. **Denial-analysis pipeline.** Substantive entity-level denials
    fire `bot-deny-analysis` issues. Analyses patch back into the
    corpus entry. No learned-rules rollup yet (v2).

11. **Weekly archiver.** Closed `bot-task` + `bot-deny-analysis`
    issues → R2 (`bot-history/<YYYY>/<MM>/<issueNumber>.json`) →
    deleted from GitHub. Keeps the issue list bounded.

12. **Realtime updates (SSE via Durable Object).** Per-entity SSE
    stream; mutations + ingests push events; admin UI consumes via
    EventSource. Multi-tab consistency + analysis-ready toasts. Up to
    this phase, the UI worked off on-load fetches alone.

13. **Conflict proposals + reconciliation UI.** The
    both-sides-changed case from the drift 2×2 (Sanity-side
    generator). UI surfaces conflicts with side-by-side reconcile.

14. **Janitor + learned-rules rollup + remaining op types.**
    `remove-edge`, `delete-entity`, `obsolete-outline` ops. Janitor
    sweep for half-applied accepts / orphan bundles. Learned-rules
    monthly rollup once corpus has ≥20 analyses per kind.

15. **Roll out: which entity kinds are ready when.** After phase 6,
    proposal-preview works for: **Person, Unit, Organization, Station,
    Transport** (already controller-view clean). After phase 4: also
    **Incident, Outline**. Location: deferred (no standalone detail
    page yet; revisit when a proposal needs to preview a Location).

## Open questions before phase 1

- **History log retention.** Keep forever, or trim by age / by entity?
  Lean: forever for v1, disk is cheap; revisit if it ever costs
  something.
- **Message UI.** Free-form text only, or structured tags (`"editorial
  inference"`, `"source: AIR 27"`, etc.)? Lean: free-form for now;
  structured tags are an easy follow-up.
- **Outline editability.** Read-only after import, or editable through
  admin (recursive proposal flow)? Lean: editable, since Jan creating
  new outlines is the whole point — this affects how outline-versioning
  flows through to derived proposals.
- **Outline-to-entity attachment model.** Manual `(Entity)-[:USES_OUTLINE]
  ->(Outline)` edges only, or selector-based (`{kind, filter}`) auto-
  attach? Lean: manual for v1, selector later — a bad selector floods the
  proposal queue.
