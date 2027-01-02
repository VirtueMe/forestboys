# Sanity sync — the bridge to cutover

How the graph keeps up with Sanity until Jan stops editing there. **Sanity is master**: every run overwrites what
differs in the graph (#548).

---

## Why

Sanity is still where Jan edits most content, and it has moved on since
the graph was imported in April. The sync report on 2026-09-27:

| Sanity type | In Sanity | In graph | New | Changed | Deleted |
|---|---:|---:|---:|---:|---:|
| person | 3 956 | 3 791 | 172 | 349 | 7 |
| event | 2 281 | 2 196 | 105 | 381 | 20 |
| transport | 1 058 | 998 | 61 | 8 | 1 |
| location | 1 161 | 1 105 | 56 | 12 | 0 |
| station | 146 | 136 | 10 | 31 | 0 |
| organization | 25 | 22 | 2 | 0 | 0 |
| district | 42 | 42 | 1 | 0 | 0 |
| outline | 31 | 30 | 1 | ? | 0 |

The graph is not a copy of Sanity, though. Import rules reshaped some data (a Sanity organization became a Unit,
outlines were split into Operations and Persons), so the sync compares against what the rule makes of a document.

---

## Principles

- **Sanity is master** for everything it holds, until cutover. A graph value that differs is overwritten on the next
  run, whether Sanity changed or not: an editor's change, an added link, an added participant and a removal alike.
- **This is a bridge, not permanent infrastructure.** When Jan judges the application mature enough, he stops editing
  Sanity; one final sync runs and the bridge is retired (see *Cutover*).
- **To keep an edit, make it in Sanity.** What a write replaces is in its backup file, and in CI in the run's artifact
  for 30 days.
- **The sync creates what it makes as `published` and never touches `state`
  on what exists** (#372, `SCHEMA.md` «Publication state»). A Sanity document is
  published by definition; an entity unpublished in the graph stays a draft
  through every run. The same goes for the Sanity photos and links it adds as
  Sources.

What Sanity does not hold has nothing to be overwritten from and stays: entities and fields with no Sanity source
(Roles, the role, dates, sources and note of a stay Sanity lists, rank history, notes, crew roles, entities made in the app), photos uploaded in the app, a hero mark or
scope on a photo, mentions of people Sanity does not have, and `state` (published or draft).

---

## Baseline

`data/sanity-baseline-2026-04/` holds the Sanity export the graph was built from (taken 2026-04-26; `data/` is
gitignored, so the copy is local). The syncs no longer read it: with Sanity as master there is nothing to tell apart.

---

## Sync

Run per Sanity type. `(:SyncState {source: 'sanity', type, importedUpTo})`
holds Sanity's own `_updatedAt` of the newest change taken in; it only
narrows which documents to look at.

1. Fetch documents with `_updatedAt >= importedUpTo` from `api.sanity.io`
   (not the CDN, which can lag), plus the full `_id` list for deletions.
   `scripts/sanity/sanity-sync.ts` does this today and writes a report.
2. For each document, compare field by field: what the import rule makes of **Sanity**, and what the **graph** holds.

| Verdict | When | Action |
|---|---|---|
| unchanged | they agree and the stamp says so | nothing |
| already | they agree, the stamp is behind or missing | only the stamp moves |
| clean | they differ | Sanity's value is written |

3. New documents: run the type's import rule, apply directly (the rule
   may send doubtful cases to review — e.g. an event that could be an
   Incident or an Operation).
4. Deleted documents: the node is removed (#571), for people, events, locations, stations, transports,
   outlines, organizations and districts (`scripts/lib/removed-sync.ts`). Its texts, notes and names go with
   it, and links entered in the graph (stays, rank history, mentions) are no reason to keep it. Where Jan
   merged a duplicate, the event sync puts the survivor on the events. A node with no `sanityId` (made in the
   app) is never removed, and an empty answer from Sanity removes nothing.
   A run that would remove more than half of a kind (and more than 10) stops without writing, unless
   `--allow-mass-delete` is passed. The removed nodes are saved first to
   `data/sanity-delta/<name>-removed-<time>.json`.

An empty name or title in Sanity is never applied, nor an empty or malformed slug: it is listed, and the rest of the run
goes on.

### The rule, ported

The person import rule lives in the Clojure migration (`migration/src/linge/`).
The sync uses a TypeScript port, `scripts/lib/person-rule.ts`, so the sync
tooling stays in one language.

### Stamps

`<field>_sha` on the node is the hash of the Sanity value last taken in (`<field>_graphSha`, on a person, of what the
rule made of it). It records what was taken in; it no longer decides whether a graph value may be overwritten.

### Slugs

Slug changes follow Sanity. The graph app isn't live, while the live site
already uses Sanity's slugs, and Jan reuses freed slugs (the Reidulf Larsen
split: the old person became `reidulf-larsen-wt`, a new one took
`reidulf-larsen`). Renames run first, in one transaction, via temporary
slugs; description ids follow the slug. A renamed person keeps the old slug as a `SlugAlias` (#96, docs/SCHEMA.md), so the old address still leads to the page. A slug renamed in the app is renamed back the same way. A slug Sanity hands to another person in the same run is theirs: the alias goes (`dropShadowedAliases`), as does the alias of a person who is deleted. The sync does not rewrite links in descriptions: the text it imports from Sanity already carries Sanity's slugs.

### Person fields derived from the name

The name carries the rank and the status marker. Where Sanity's name states them, the graph takes them, over an
editor's choice too. Where it states none, only the import's own claim goes: a rank, type or status set in the editor
stays, because Sanity holds nothing for it. The rank history is never synced (`PERSON-RANKS.md`).

S/Lt means two ranks in Sanity, told apart by position: American airmen are written rank-first, "S/Lt. Davis Jere L"
(Second Lieutenant, USAAF); Norwegians rank-last, "Jan Helen S/Lt" (Sub Lieutenant, navy)
(`LEADING_ABBR_TO_RANK` in person-rule.ts, `leading-abbr->canonical` in parse.clj).

### Where it has run

The scripts use `.env`, which is the **local** Neo4j. Production Aura
(`.env.production`) has had none of this. Status on 2026-10-02, local only:

| Step | Script | Result |
|---|---|---|
| Stationed roles | `scripts/seed/seed-roles.ts` | 5 roles |
| Person descriptions | `scripts/sync/import-person-descriptions.ts --write` | 3 462 |
| Person sync | `scripts/sync/sync-person.ts --write` | 259 changed (20 slug renames), 173 new; 37 left for review |
| Rank split | `scripts/migrations/migrate-rank-split.ts --write` | 3 964 `RANK` edges; 1 history entry (PERSON-RANKS.md) |
| Person sync | `scripts/sync/sync-person.ts --write` | 3 changed |
| Person sync, review | `scripts/sync/sync-person.ts --write --accept-review=…` (list above) | 34 changed (5 slug renames); 3 held |
| Person sync, review | `scripts/sync/sync-person.ts --write --accept-review=na` (2026-10-02) | 1 changed (1 slug rename); 2 held |
| Person sync, review | `scripts/sync/sync-person.ts --write --accept-review=kare-helland` (2026-10-02) | 1 changed |
| Rank table | `scripts/migrations/migrate-rank-table.ts --write` (2026-10-02) | Second Lieutenant (USAAF); 2 people: Prilliman, Polansky |
| Person sync, review | `scripts/sync/sync-person.ts --write --accept-review=2lt-polansky-henry-l` (2026-10-02, after his rank was set in the editor) | 1 changed (1 slug rename); 0 held |
| Rank table | `scripts/migrations/migrate-rank-table.ts --write` (2026-10-02, S/Lt by position) | 9 people: 7 Second Lieutenant, 2 Sub Lieutenant |
| Person sync, deleted | `scripts/sync/sync-person.ts --write --accept-delete=…` (2026-10-02, all 7) | 7 deleted; 5 event edges moved to the survivor (Aksdal ×3, Øygard, Vestrheim) |
| Events → Operation | `scripts/migrations/migrate-events-to-operation.ts --write` (2026-10-02) | 2 195 Incidents → Operation; 7 974 PARTICIPATED_IN |
| Missing references | `scripts/sync/import-missing-refs.ts --write` (2026-10-02) | 51 Location, 2 Station, 58 Transport |
| Event re-import | `scripts/sync/reimport-events.ts --write` (2026-10-02) | 2 196 deleted, 2 279 Operations, 8 graph additions re-attached; new baseline |
| Event sync, first run | `scripts/sync/sync-event.ts --write` (2026-10-02) | 2 279 events stamped; 0 changes |
| Rank table, type | `scripts/migrations/migrate-rank-table.ts --write` (2026-10-02) | 18 people civilian → soldier (ranks set by sync, rank table or editor without the type) |

Production: the Aura Free instance (`f8cb9726`) was deleted for
inactivity — Aura Free needs regular writes. A new instance is loaded from
a dump of the local graph (`data/dumps/neo4j.dump`, 2026-10-02: 23 676
nodes, 45 852 relationships), which already holds every step above, so the
steps aren't replayed there.

Scripts reach production only with `--production` (`scripts/lib/env.ts`):
it reads `.env.production` and connects with `PRODUCTION_NEO4J_URI`,
`PRODUCTION_NEO4J_USERNAME`, `PRODUCTION_NEO4J_PASSWORD` (environment
variables win — the CI secrets use the same names), printing the target
first. The new instance is `ad896296`. Without it they read `.env` and refuse a NEO4J_URI that
isn't localhost. Writing still needs `--write`. A daily job running
`sync-person.ts` and `sync-event.ts` with `--production --write` keeps
Jan's edits flowing in and the instance alive (both write
`SyncState.at`).

CI has no `data/`; the syncs need none. Each run keeps its plans and undo snapshots as a workflow artifact
(30 days), and «Run workflow» with *write* unticked is a dry run against production.

### Events

A Sanity event is closest to an **Operation**: organization, from/to
locations and stations map one-to-one (`ORCHESTRATED_BY`, `FROM`/`TO`,
`FROM_STATION`/`TO_STATION`), people become `PARTICIPATED_IN`. An Incident
is a reshaping — one place, no organisation of its own — so it is
proposed, never applied by the sync.

- 2026-10-02: every Sanity event in the graph became an Operation
  (`scripts/migrations/migrate-events-to-operation.ts`, local: 2 195 flipped, 7 974
  person edges kept with their properties). The flip is the shared rewrite
  in `functions/_lib/event-kind.ts`, also used by the kind endpoint.
- New events come in as Operations; changed fields apply to the node with
  that `sanityId`, whatever its label.
- Classification proposes Operation → Incident per event as a bundle;
  accepting it demotes (and drops `ORCHESTRATED_BY`).

Bundles can come from the sync (`origin: {type: 'sanity'}`) and carry
`set-props` and `set-kind` (PROPOSALS.md, "Bundle origin").

**Re-import, 2026-10-02.** The field report (`scripts/sanity/sanity-event-fields.ts`)
showed the graph's events still matched the April import on every field
but one — and Sanity had moved on: 379 changed, 104 new (31 of them Jan's
new "WT Station …" events), 20 deleted. Syncing that event by event would
have been slower than taking Sanity in again, so:

1. `scripts/sync/import-missing-refs.ts --write` — the 51 Locations, 2 Stations
   and 58 Transports events refer to that were new in Sanity since April
   (round_one.clj's rule). The organizations "Avd D. Mi IV" and "COHQ" and
   the district "D41-Finnmark" are shaped by hand and left for that.
2. `scripts/sync/reimport-events.ts --write` — backup, delete the 2 196 events,
   create 2 279 Operations from Sanity (the WT station template
   `wt-stationmal` excluded: `EXCLUDED_EVENT_SLUGS`), re-attach the 8 graph
   additions (Martin Linge's editor links and note, the Haslund pair on
   Gulltransporten, `AT hovann`). Martin Linge's link to "Første møte om
   motstandsbevegelse i London", lost in a relation-editor save, is back.
3. The Sanity events taken in are the new baseline:
   `data/sanity-baseline-2026-10/sanity-event.json` (`EVENT_BASELINE`). The
   field report then shows 0 changed, 0 new, 0 deleted, every field agreeing
   but the three hand-shaped references.

For Jan: location "Sander - Skarnes bro" has the slug `60.2314300 ` and
lat = lng = 11.81378; transport "Handley Page Halifax II" has no serial
(slug `handley-page-halifax-ii-`).

**Sync** — `scripts/sync/sync-event.ts`, a plain bridge like the person sync;
judgement (Incident candidates, trips under their named operation,
incidents in descriptions) is left to separate analysis jobs that propose
bundles.

- Every event carries field stamps (`<field>_sha`, `scripts/lib/event-sync.ts`). A field where the graph differs is
  written with the import's rule (`scripts/lib/event-rule.ts`, shared with the re-import).
- Descriptions are compared and saved with their AIR 27 references made links to the National Archives search
  (`eventDescription()` in `event-rule.ts`, `linkArchiveBlocks()` in `src/utils/archiveRefs.ts`, #106).
  `AIR-27-2159-22 p24` becomes a span with an ordinary `link` mark. Only AIR 27 — the HS series are left alone (Jan).
- People, transports and links compare whole: what was added in the graph goes, and a person taken off an event
  takes their crew assignment with them. A person or transport made in the app (no `sanityId`) stays. Links to targets the graph doesn't have yet are left out of the comparison.
  People and transports are compared in Sanity's order; photos of events and people in order and with their captions.
- An empty title, or an empty or malformed slug, is listed and not taken. A renamed event keeps its old slug as an alias.
- New events are created as Operations; deleted ones are removed (#571).
- **A description split into sections** (#259, the ANCC minutes) is compared as the sections joined together. While
  that is Sanity's text the split stays; otherwise the sections are replaced by Sanity's one.
- Backs up touched events first.

### Tables in descriptions (#260)

The editor's `preformatted` style does not exist in Sanity. Every place that takes a description in runs the
blocks through `preformattedFromSanity` (`scripts/lib/preformatted-blocks.ts`), which sets it on the blocks
the renderer once drew as tables. That keeps the graph and the import the same text, so a migrated
description is not written over every night. The photo copy (`backfill-images.ts`) rewrites Sanity image links inside
descriptions, so both sides are compared in that form (`asBucketLinks`). A gallery that lists a photo twice counts it
once. Both were needed for a second run to find nothing.

### Descriptions of transports, stations and locations

Their descriptions were never imported (#99); the pages showed none. One sync
carries them, and keeps carrying Jan's edits, for the types listed in `KINDS`
(`scripts/lib/description-sync.ts`): **transports**, **stations** and **locations**. Only the description: their links have a sync of their own (below).

`node scripts/sync/sync-description.ts --type=transport|station|location|outline|all [--production] [--write]` (a dry
run unless `--write`; the daily job runs `--type=all`). Per node:

```
(n)-[:HAS_CONTENT]->(Description {id: 'desc:<kind>:<slug>:1', order: 1, content})
```

the shape the editor writes (`functions/api/admin/<kind>/[slug]/sections.ts`) and
the person import wrote. `content` is Sanity's Portable Text with its AIR 27
references made links (`linkArchiveBlocks`, #106), so a description is stored
the same way for every type. The stamp sits on the parent node, as for people:
`description_sha` (the hash of that value as last taken in), with
`description_sourceRef`, `description_state: 'candidate'` and
`description_sanityUpdatedAt`.

| Verdict | When | What happens |
|---|---|---|
| unchanged | the graph holds Sanity's text (or neither has any) and the stamp says so | nothing |
| new | nothing in the graph, text in Sanity | imported |
| clean | the graph differs | Sanity's text is written; none in Sanity removes the graph's |
| already | the graph holds Sanity's text, the stamp does not say so | only the stamp moves |

The order-1 Description keeps its node, id and edges (an editor's citations stay); other sections go. Before writing,
the nodes it will change are saved to `data/sanity-delta/description-before-<type>-<time>.json`;
`SyncState {type: '<kind>-description'}` records the run.

### Transports — their own fields

`name`, `type`, `unit`, `regser` and `gallery` were imported once (April, and
`import-missing-refs.ts` for the new ones) and never again (#112). One sync
carries them: `node scripts/sync/sync-transport.ts [--production] [--write]` (a dry run unless `--write`; the daily job runs it
before the event sync, so a new transport has its node when an event links it).
`reserve` is not synced.

Where the graph keeps each field:

| Sanity | Graph |
|---|---|
| `name` | `canonicalName` |
| `type` | `type` (+ `type_state`, `type_sourceRef`) |
| `regser` | `regser` (+ `regser_state`, `regser_sourceRef`) |
| `unit` | `rawUnit` (+ `rawUnit_state`, `rawUnit_sourceRef`) |
| `gallery` | `HAS_IMAGE {order}` to the Sanity-CDN `Source` images, in Sanity's order (#420) |

The import stores the unit as `rawUnit`; the transport editor writes `unit`
(`functions/api/admin/transport/[slug]`). Where a node has `unit`, that is its
value: the page and the lists read `coalesce(unit, rawUnit)`, and the sync treats
it as the graph's value. When the sync applies Sanity's unit it writes `rawUnit` and
removes `unit`.

**Whitespace.** Sanity values carry stray whitespace (`regser` is `" 42-7612"`,
names have runs of spaces and tabs). Values are compared tidied (trimmed, runs of
whitespace collapsed to one space; `src/utils/tidyText.ts`), the graph gets the
tidied value, and the stamp is the hash of it. A value that differs only in
whitespace is therefore `already` — and is rewritten tidied. Slugs are not
touched (#96, #115).

Stamps: `<field>_sha` per field on the node (`name_sha`, `type_sha`, `unit_sha`, `regser_sha`, `gallery_sha`), the
hash of the tidied Sanity value last taken in. The verdicts are `clean` and `already` (*Sync*).

The gallery is compared as Sanity's image assets in order: a Sanity image Sanity no longer has is removed and `order`
is set; an image uploaded in the app, and a hero mark, scope or caption on an edge, stay.

New transports (a Sanity document with no node) are created with the import's
rule, tidied and stamped; a slug already taken is an error. Nodes with no Sanity
document are listed. Before writing, the nodes it will change are saved to
`data/sanity-delta/transport-before-<time>.json`; `SyncState {type: 'transport'}`
records the run.

### Locations and stations — their own fields

Until #155 only their descriptions were synced: a place new in Sanity got no node,
and one edited in Sanity kept its April values. One script per kind carries them,
on shared rules (`scripts/lib/place-sync.ts`, the run in `place-sync-run.ts`):
`node scripts/sync/sync-location.ts [--production] [--write]` (#296) and `scripts/sync/sync-station.ts` with the same
flags (#297). A dry run unless `--write`; the daily job runs both before the event
sync, so a new place has its node when an event links it.

| Sanity | Graph |
|---|---|
| `title` | `canonicalName` |
| `coordinates` | `lat`, `lng` (+ `_state`, `_sourceRef`); compared as `lat,lng` to 6 decimals, `alt` not kept |
| `gallery` | `HAS_IMAGE {order}` to the Sanity-CDN `Source` images, in Sanity's order |
| `type` (stations) | `type` (+ `type_state`, `type_sourceRef`), tidied: the import kept `"Airfield "` |
| `slug` | `slug`; a rename keeps the old slug as a `SlugAlias` on `/map/` or `/station/` (#96) and the description id follows |

Not synced here: `links` (their own sync, below), `people` (*Who was at a place*, below), a location's `movie` (17 of them; it stays in Sanity), and the description
(its own sync above).

Stamps and verdicts are the transports' (`name_sha`, `coordinates_sha`, `type_sha`, `gallery_sha`, `slug_sha`), and
the gallery is handled the same way.

A rename is written in two phases (to a placeholder, then the new slug), so a chain
never holds a slug twice; a slug that would be used twice after the run, or is
malformed, is an error and nothing is written. New locations get the import's
properties, stamps and gallery. A node whose Sanity document is gone is removed
(#571). Before writing, the nodes it will change are saved to
`data/sanity-delta/<kind>-before-<time>.json`; `SyncState {type: 'location'}` or
`{type: 'station'}` records the run.

### Who was at a place (#553)

`location.people[]` and `station.people[]` → `(:Person)-[:STATIONED_AT]->(place)` (`PERSON-STATIONED-AT.md`). One sync
carries both: `node scripts/sync/sync-stay.ts [--production] [--write]` (rules in `scripts/lib/stay-sync.ts`). A dry run
unless `--write`; the daily job runs it after the person, location and station syncs.

Sanity says only that a person was there, so the sync compares (person, place) pairs:

| Pair | What happens |
|---|---|
| listed, not linked | one stay is made as the first import made it: `candidate`, undated, default role (R14) |
| linked, not listed | every stay of the pair goes, with its note |
| both | left alone |

Role, dates, sources, notes and further periods exist only in the graph, so they stay on a listed pair. A pair is only
removed when the person and the place both have a Sanity document: links of people and places made in the app stay.
One deleted in Sanity is removed, with its links, by its own sync (#571). A listed person or place the graph lacks is reported.
Removed stays and their notes are saved first to `data/sanity-delta/stays-before-<time>.json`.

### Links of transports, locations and stations (#118)

Events and people sync their `links`; these three types only got links when an
import created the node, so a link Jan added or fixed in Sanity later never
arrived. One sync carries them for all three, parameterised by kind like the
descriptions: `node scripts/sync/sync-link.ts --type=transport|location|station|all
[--production] [--write]` (rules in
`scripts/lib/link-sync.ts`). A dry run unless `--write`; the daily job runs it after
the station sync, before the events, so a node a sync just made gets its links in
the same run.

What a link is comes from `importableLinks()` / `linkSource()`
(`scripts/lib/person-rule.ts`, #113): trimmed, http(s) only, one `:Source` per
address, the same id as for events and people. The edge is
`(n)-[:REFERENCED_IN]->(:Source)`. Every such edge is compared, and one Sanity does not list is removed, one an editor
added included (the `Source` node stays).

The stamp is `links_sha` (the hash of the set of URLs last taken in) with `links_sanityUpdatedAt`. Before a write the
nodes it changes are saved to `data/sanity-delta/links-before-<type>-<time>.json`.

### Organizations and districts (#300)

Sanity holds 26 `organization` and 42 `district` documents (`name`, and a `color` for an
organization). Both were imported once; the import reshaped them, so the sync compares
against what the import rule made, not a raw copy:

| Sanity | Graph |
|---|---|
| organization `name` (`NN-Name` or `Name`) | `canonicalName` (the name), `sortPrefix` (the number), `rawName` (as written) on an `Organization`; compared as `prefix\|name` |
| organization `color.hex` | `color` |
| district `name` | `canonicalName` of a `Unit {type: 'district'}` |

`node scripts/sync/sync-org.ts --type=organization|district|all [--production] [--write]` (rules in `scripts/lib/org-sync.ts`). A dry run unless
`--write`; the daily job runs it before the events, so an organization or district new in
Sanity has its node when an event links it.

Stamps and verdicts are the places' (`name_sha`, `color_sha`). A document new in Sanity gets a node by the import's
rule: an organization's slug is its canonical name (`slugify`: lower case, æ ø å → ae o aa, anything else a hyphen), a
district's its trimmed name, and a district is a `Unit` of type district.

- **The slug is made once.** A Sanity rename updates the display name (and an
  organization's prefix and raw name) and leaves the address alone: events link by
  `sanityId`, and a district `Unit` has no slug-alias route (`KIND_ROUTES`), so its old
  address could not be kept.
- The eight organizations the graph made without a Sanity document (`haeren`, `raf`,
  `marinen`, …) are not touched: the sync only looks at nodes with a `sanityId`.

### Outlines (#301)

An outline is Jan's text, and what is made of it is a **bundle** he reviews entity by
entity (`PROPOSALS.md`, *Origin of what a bundle creates, and the version of an outline*).
The sync keeps the outline's node true to Sanity and decides nothing about what goes into
the graph. Three scripts carry it, in this order in the daily job:

| Script | What |
|---|---|
| `sync-outline.ts` | a node (and its single Description) for an outline new in Sanity; `title` → `canonicalName`; `people` → `MENTIONS` to the people the graph has, with Sanity's order as `order` on the link (a mention of a person Sanity no longer names is removed); `gallery` → `HAS_IMAGE` (the Sanity-CDN images, an editor's images and edge settings stay) |
| `sync-link.ts --type=outline` | `links` → `REFERENCED_IN` (*Links of transports, locations and stations*) |
| `sync-description.ts --type=outline` | the text: the order-1 Description, `description_sha`, as for the other types |

Stamps and verdicts are the places' (`title_sha`, `people_sha`, `gallery_sha`,
`description_sha`, `links_sha`). The slug is made once and `sanityRev` is not moved: the
version of an outline is the hash of its text (#157), Sanity's `_rev` goes at the cutover
(#159). The text is taken as Sanity has it (no AIR 27 links), the way the import wrote it.

**No bundle is requested by the sync.** When the text moves the outline's version moves
with it: an outline nothing was absorbed from is `new`, an absorbed one is `stale`, and the
admin's «request a bundle» (`POST /api/proposals/request`: a `bot-task` issue, Claude, ingest)
makes the new bundle, which Jan reviews; the old one stays closed. An outline absorbed and
changed in Sanity afterwards is therefore a new bundle, nothing special in the sync. None is
absorbed yet.

**An outline made in the app (#433)** is an outline with no `sanityId`: `POST /api/admin/outline/new`
makes the node with a slug and a title and nothing else, and that absence is the mark. All three
scripts select the nodes they update with `sanityId IS NOT NULL` (`GRAPH_QUERY`, the description and
link syncs), so none of them updates it, and none counts it as «no Sanity document». Its slug is
taken, though: `sync-outline` reads every outline slug, so a Sanity outline that arrives later with
the same slug is a `slug taken` error in the report and is not created; the app's outline stays as
it is. `import-outlines.ts` is the one script that would overwrite it (`MERGE` on the slug), and it
is a one-shot import. `scripts/lib/outline-sync.neo4j.test.ts` and
`functions/api/admin/outline/[slug]/index.neo4j.test.ts` hold this.

Gallery and links are in the graph but
the outline page does not show them yet.

### Site pages and partners (#535)

`scripts/sync/sync-page.ts` (rules in `scripts/lib/page-sync.ts`) carries three Sanity types into the `Card`s of the
start page and the about page, in the daily job:

| Sanity | In the graph |
|---|---|
| `home` (`description`, `topCards`, `bottomCards`) | `Page` `home`: the top cards, a title card from `description`, the bottom cards |
| `aboutUs` (`description`) | `Page` `about`, its text card; a first line followed by a blank one is the card's title |
| `partner` (`title`, `image`, `description`) | the `bottom` cards of `Page` `about`, each with its logo, ordered by document id |

What the admin pages (`AdminPagesView`) changed on one of these cards is written over by the next run, as everywhere.
There are no `_sha` stamps: the cards are compared as they are.

- A card carries `sanityKey`, the Sanity item it stands for. The imported cards are recognised by title, else by the
  id the import gave them, and stamped on the first run.
- A card is written only when its title, words, links, picture or place differ. Keys and how the text is cut into
  sections do not count. A rewritten text is one section, and its citations are gone (they are in the backup).
- `layout`, `kind` and `headingLevel` are the graph's: set on a new card, then left to the admin.
- A new item makes a card; an item gone from Sanity removes its card. A card made in the admin, which matches no
  item, is listed and left.
- An answer without the home page, the about page or any partner stops the run: nothing is removed on a failed read.
- A write first saves both pages' cards to `data/sanity-delta/pages-before-<time>.json`. In CI that file is in the
  run's artifact, kept 30 days.

### The airfield (#302)

The one `airfield` document («RAF Sullum Voe») is not imported: it duplicates the station `raf-sullom-voe` (identical
coordinates), a type `station` replaced; airfields as a kind of station is #303. Still to ask Jan: does the Studio
still offer an «airfield» type? Nothing here depends on it.

### Reshaped documents — curated mappings

Where the import did more than copy fields, the three-way compare has
nothing to compare against. These get a **curated mapping**: a small
record of what the import did and which Sanity fields it read.

```
(:Mapping {
  sanityId, sanityType,
  inputs:  '{"people":"9c02…"}',   // sha per Sanity field it read
  ops:     '<bundle ops, PROPOSALS.md format>',
  state:   'active' | 'stale'
})-[:PRODUCED]->(node / edge owner)
```

If an input field changes, the mapping goes `stale` and a review bundle
proposes a new one; until then the old one stands. Known cases:

- Outlines absorbed into Operations / Persons: the nodes we made from outlines before the bundle pipeline are
  converted into bundles Jan accepts (#158, `BUNDLE-FORMAT.md`, *Earlier absorptions*); after that no node is a
  reshaping nobody reviewed, and what an absorption makes is a bundle (`PROPOSALS.md`)

This is the "living bundle": the mapping is not archived after it is
applied, it stays attached to its source until cutover.

---

## Unpublished edits (#541)

A run that writes a change to a person drops that person's working copy, the edits saved and not yet published: Sanity
is master. That is a person whose fields or description change or who is removed, someone put on or taken off an event
or a location or station, and everyone who loses a link because what it led to is removed. A run that changes nothing
for a person leaves the copy. A dry run lists what a write would drop.

A unit's copy (#583) is dropped when the run writes to the district, and when a member or attendee of it is removed.

A location's or a station's copy (#585) is dropped when a place sync writes a value, gallery or slug to it, when a stay
sync adds or removes a stay there, when a person stationed there is removed, and when the place itself is.

An event's copy (#584, #610), an operation's or an incident's, is dropped when the event sync writes a value to it, when
something linked to it is removed, and when the event itself is.

A transport's copy (#626) is dropped when the transport sync writes a value or gallery to it, when a crew member of it is
removed, and when the transport itself is. Equipment is not synced; its copy goes only when something paired with it is
removed.

An organization's copy (#627) is dropped when the organization sync writes a value to it, when a unit or an event linked
to it is removed, and when the organization itself is.

An outline's copy (#628) is dropped when the outline sync or the description sync writes to it, when a person it
mentions is removed, and when the outline itself is.

Only production's copies are reached, over R2's S3 API (`milorg-working`, the `R2_*` credentials). Where the bucket
cannot be reached the sync still writes, and the step fails.

---

## Cutover

1. Jan decides the application is mature enough.
2. Sanity is made read-only (or Jan simply stops editing).
3. A final sync runs, and the daily job is turned off.
4. The graph becomes the authority. `SyncState`, `Mapping` nodes and the
   baseline can be dropped or archived; `sanityId` stays on nodes as
   provenance.
5. The public site on `main` moves off Sanity (tracked separately).

Until then an edit made in the graph to something Sanity holds lasts until the next run.

---

## Open questions

1. **Per-type cutover?** Can Jan stop editing one type in Sanity (e.g. people) before the others?
2. **An entity deleted in the app** (in the trash, #519) is not made again, though Sanity still has it. Should Sanity
   decide this too?
