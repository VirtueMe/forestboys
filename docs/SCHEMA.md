# Neo4j Graph Schema

Pure data spec — node labels, properties, edges, controlled vocabularies, and rules. Use this when authoring a Cypher migration round, validating an import, or planning a Sanity → Neo4j mapping.

For the Sanity-document → Neo4j-node mapping table see `NEO4J-MAPPING.md`.
For the long-term architecture rationale see `DB.md`.
For the proposal-flow that uses Outline nodes to drive Claude-generated edits see `PROPOSALS.md`.

This document defines the graph. It deliberately says nothing about how it's queried, edited, or rendered.

---

## Identity & naming

| Property        | Meaning                                                                                  |
|-----------------|------------------------------------------------------------------------------------------|
| `id`            | A page's permanent random id (**Page id**, below). Never changes, unlike `slug`. |
| `slug`          | URL-safe identifier. Unique within a label. The MATCH key for all reads.                 |
| `canonicalName` | Display name. Required on every first-citizen node.                                      |
| `sanityId`      | Original Sanity document `_id`. Kept for traceability + as MERGE target during migrations.|
| `state`         | `draft` or `published`: whether visitors see the entity (see **Publication state**). Entity nodes only. |
| `name` / `title` | **Legacy** display fields from the Sanity import. Until the slug+canonicalName backfill completes, MATCH on `coalesce(canonicalName, title|name)`. |

**Rules:**

- `slug` MUST match `/^[a-z0-9-]+$/`.
- The literal `new` is reserved as a slug — used by the in-page create form.
- `slug` uniqueness is scoped to the label (a `Person {slug:"x"}` and a `Unit {slug:"x"}` may coexist, but two `Person {slug:"x"}` may not).
- Migration rounds MERGE on `sanityId`; reads MATCH on `slug`.
- A renamed page keeps its old slug as a `SlugAlias` (below). A slug is taken when a live node **or** an alias has it in the same address space (`/events/` for Operation and Incident alike), so a new page cannot take over an old address.

---

### Page id

Every node with a page of its own (`Person`, `Unit`, `Organization`, `Station`, `Transport`, `Operation`, `Incident`, `Location`, `EquipmentType`, `Outline`; `functions/_lib/page-id.ts`) has `id`, a random UUID (#545). Unique within a label (`scripts/migrations/add-page-id-constraints.cypher`).

- Every create sets it with `randomUUID()`: the editors (`createEntity`), an accepted `create-entity` (a bundle cannot choose it) and the sync. `page-id.test.ts` finds a create that does not.
- It never changes: a rename, a sync update and a relabel keep it, a trash restore brings it back (or gives one to an entity deleted before #545), `reimport-events` carries it over by `sanityId`. A duplicate gets its own.
- A page the sync deletes takes its id with it; one deleted and made again in Sanity is a new page.
- It does not travel in a package and is not shown to the proposal bot.
- Older pages got one from `scripts/migrations/backfill-page-ids.ts`.
- A working copy (#521) is stored under it and refers by it: `Person:<id>` at the end of an edge, `/person/<id>` in a link, the id in a person mark (`src/utils/workingRefs.ts`). `publishableOps` (`functions/_lib/working-refs.ts`) turns them into the slugs and labels of the day, refuses a reference to a page that is gone, and compares a description in id form, so a rename is not a change.

---

## Cross-cutting conventions

### Description model — `HAS_CONTENT`

All entity descriptions use the same shape:

```
(entity)-[:HAS_CONTENT {order}]->(d:Description {id, order, content})
```

- `content` is a JSON-stringified Portable Text block array.
- `id` MUST be `desc:<kind>:<slug>:<order>` (e.g. `desc:unit:linge:1`).
- `order` is 1-based.

Per-section citations:

```
(d)-[:CITES {inline: bool}]->(s:Source)        // inline footnote markers
(d)-[:SOURCED_FROM]->(s:Source)                // "based on" attribution for the section
```

**Rule:** never store rich text in a node or edge property like `r.description` outside of a `Description` node. Short scalar edge metadata (role, order, dates, flags) stays on the edge; any rich text MUST live on a `Description`.

**Rule:** per-Description `recordedDate` / `author` / multi-voice attribution is **not** part of the spec. Don't add it without an explicit decision.

### Legacy `ABOUT` description model (deprecated)

The Sanity-outline-migration produced:

```
(d:Description {recordedDate, author, content})-[:ABOUT]->(:Unit)
```

These exist only on `Unit` nodes. Migration target: convert each to `(:Unit)-[:HAS_CONTENT]->(:Description)`.

### Source citations — `SourceRef` strings

Two ways to attach sources:

1. **First-class edges** (`CITES`, `SOURCED_FROM`, `REFERENCED_IN`, `EXTRACTED_FROM`, `FROM`) — preferred for all new content.
2. **`sourceRef` strings** stored in node properties or edge `sourceRefs[]` arrays.

`sourceRef` string format:

```
<source-id>[#<kind>:<entry>[,<entry>]*]
```

- `<source-id>` — Source node `id`, Sanity snapshot path, or synthetic ID (`sanity-migration`, `default:menig-soldier-baseline`).
- `<kind>` ∈ `page | line | chars | block | time` (extensible).
- `<entry>` — point (`47`) or range (`47..52`); commas separate disjoint entries.
- Fragment is optional — bare `<source-id>` means "the source as a whole."

Examples:
- `urn-nbn-2010091308034#page:47,89,120..130`
- `youtube:VBXZl0Pr3rw#time:02:34..03:15`
- `archive:HS7-182#page:49..51`
- `default:menig-soldier-baseline` — synthetic, unsourced default
- `editorial:jan-warberg:2026-04-19` — synthetic editorial decision

**Parse rule:** split on `#`, then on `:`, then on `,`, then on `..`. Backward-compatible with bare `<source-id>` refs.

### A Source's page — `/source/<id>` (#179)

Every `Source` except a photograph (`type = 'photograph'`) has a page: title, type, author, date, link, description and
what is `REFERENCED_IN` it. A photograph has none; it keeps its place on the page that shows it. The page is public, under
the ordinary draft rule (*Publication state*): a draft Source is «ikke funnet» to a visitor, and a draft that cites a
published Source is not named. Lists of sources link out to the source itself, with «Om kilden» beside it for this page.

The path is what `entityPath('Source', id)` gives, so a package's `source.path` for a Source is its page. Sources are not
in `/sitemap.txt`: an unknown id shows «ikke funnet» with status 200.

### `HAS_IMAGE` + photo metadata

```
(entity)-[:HAS_IMAGE {order, caption, scope, isHero}]->(s:Source {kind, ...})
```

Edge properties:

| Prop      | Type     | Meaning                                                                                |
|-----------|----------|----------------------------------------------------------------------------------------|
| `order`   | int      | Gallery position on this attachment.                                                   |
| `caption` | string   | Per-attachment caption (same Source can have different captions on different entities).|
| `scope`   | enum     | `'entity'` pins to this attachment only (do not propagate). Absent ⇒ propagate.        |
| `isHero`  | bool     | At most one `true` per entity (UI convention, not graph-enforced).                     |

`Source.kind` controlled vocabulary (when `Source.type = 'photograph'`):

`portrait | group | action | scene | document | artifact | uniform | landscape`

**Photos added in the app (#414).** An editor adds, captions, reorders, sets the hero of and removes an entity's *own* `HAS_IMAGE` edges in edit mode (`PhotoEditor`, `/api/admin/<kind>/<slug>/images`; editors and admins). The file goes through the shared door (`storeImage`, #408), so `Source.url` is `/images/<id>` and the `Source` is `{id: 'img:upload:<id>', kind: 'photograph', type: 'photograph', license?, attribution?}` with no `sanityKey`. The Sanity sync recognises its photos by `img:sanity:` ids and Sanity keys (`scripts/lib/sanity-image.ts`), so it leaves these alone. A new photo gets the next `order`, and the first photo of an entity is its hero. Removing a photo deletes the edge only: the `Source` and the files stay, since an id is a content hash and the same photo can hang on another entity.

**Propagation rule:** when a query traverses `HAS_IMAGE` from one entity through another (e.g. an Org's gallery aggregating photos from its Units), every propagating hop MUST exclude `WHERE coalesce(h.scope, 'propagate') <> 'entity'`. Direct (own) hops MUST NOT apply this filter.

### Hierarchical filter rule

For node types with `PART_OF` hierarchies (Unit, Organization, VesselClass):

- A *top-level* node has no outbound `PART_OF` to its own label.
  - Top-level Unit: `WHERE NOT (u:Unit)-[:PART_OF]->(:Unit)`
  - Top-level Organization: `WHERE NOT (o:Organization)-[:PART_OF]->(:Organization)`
- *"All descendants of"* queries traverse `PART_OF*0..`:
  - `MATCH (p:Person)-[:MEMBER_OF]->(:Unit)-[:PART_OF*0..]->(u:Unit {slug: $slug})`

Event hierarchy (Incident/Operation) uses `RELATED_TO {kind:'contains'}` instead — same containment semantics, opposite direction (parent → child), traversal pattern is `(:Operation {slug:$slug})-[:RELATED_TO {kind:'contains'}*0..]->(:Incident|Operation)`.

### Aggregation by query, not duplication

When an entity has parts (Operation → sub-Operations, Organization → sub-Units), derived properties (all locations used, all people involved, full timeline, all sources) MUST be computed by graph traversal at read time. **Never copy child data onto the parent.**

### Sort convention for annotated edges

Edges that carry `description` (info-marker tooltip text) or non-empty `sourceRefs[]` are *annotated* — they sort **last** in any ordered traversal:

```cypher
ORDER BY CASE WHEN r.description IS NOT NULL THEN 1 ELSE 0 END,
         coalesce(r.order, 999), name
```

The lists an editor orders by hand are the exception: the **people of an event** (`PARTICIPATED_IN` / `INVOLVED_IN`), the **transport of an event** (`USED` to `Transport`), the **members of a unit** (`MEMBER_OF`, the unit's own before those of its sub-units), the **people of a course** (`ATTENDED`: everyone starts together, so the order is the enrolment order) and the **units of an organisation** (`PART_OF`). `order` is the 1-based position in the list, the editor's move panel writes it, and it wins over the annotation: `ORDER BY coalesce(r.order, 999), name` (a unit's members: then `startDate`). An edge without an `order` sorts after those with one.

### Crew-role validation

A crew role is checked against the kind of the transport (#458). Two kinds are enough to stop «skipper on an aircraft»: `aircraft` and `vessel`.

- `Transport.kind` is `'aircraft'`, `'vessel'` or absent. Editors set it on the transport («Kategori»); `scripts/migrations/infer-transport-kind.ts` guessed it once from the free-text `Transport.type`, which stays as it is. The Sanity sync does not write `kind`.
- `Role.kinds` is a list of those kinds on a role of the `crew` scope: the kinds it fits. Empty or absent means any. Editors set it on the role («Passer for», `/admin/roles`).
- A role fits when the transport has no `kind`, the role has no `kinds`, or `kinds` contains the transport's `kind`. Nothing is blocked while kinds are missing, so unclassified data keeps working.
- The check runs when crew is saved, regular (`CREW_OF`, `functions/api/admin/transport/[slug]/crew.ts`, against the kind waiting in the working copy) and on an event (`CrewAssignment`, `functions/_lib/event-crew.ts`), in `findMisfitRole` (`functions/_lib/crew-kind.ts`). A role that does not fit fails the whole save with a message naming the role and the kind. It is rejected, not stored and flagged.
- Crew already stored is not checked again: a kind set later does not change old edges, and a save of that transport's crew does check every row it sends.

Not built, and not needed until a rule asks for it: a hierarchy of vessel classes (a role narrower than a kind, such as `flight-engineer` only on heavy bombers). A kind can be added to the list in `src/utils/transportKind.ts` when a real transport needs one (a vehicle, a train).

### Provenance + revert stamps (Sanity-sourced data)

Every Sanity-imported node carries lineage so the proposal generator can
distinguish "untouched import" from "Jan edited this locally":

| Property            | Type   | Meaning                                                      |
|---------------------|--------|--------------------------------------------------------------|
| `sanityId`          | string | Sanity document `_id`. (Also documented in identity table.)  |
| `sanityRev`         | string | Sanity's `_rev` at import time. Cheap upstream-change check. |
| `sanityImportedAt`  | string | ISO timestamp of the import.                                 |
| `sanitySha`         | string | sha256 of the imported value (stable-key-ordered JSON).      |

For PT-block-bearing nodes (`Description` in v1 scope) every block also
carries one-step revert state:

| Property         | Type   | Meaning                                                                |
|------------------|--------|------------------------------------------------------------------------|
| `previousValue`  | string | Stringified prior PT block JSON. Null when the block has never been overwritten. |
| `previousSha`    | string | sha256 of `previousValue`.                                             |
| `previousAt`     | string | ISO timestamp of the prior write.                                      |
| `previousSource` | string | `'sanity-import' | 'proposal:<ts>' | 'manual-edit'`                    |

| `previousKind`   | string | What `previousValue` holds: `'block'` (the one block a `modify-block` replaced) or `'description'` (the whole content a `set-description` replaced). Absent on writes from before it existed: those hold a block. |

Revert = swap `previousValue` back in (a block into its place, or the whole content, by `previousKind`), then clear
the `previous*` fields (one step back is the contract). See `PROPOSALS.md` for the full
proposal-flow design and the durable history log.

### Origin stamps (what an accepted bundle created)

Written by the accept step in the same transaction as the entity (`functions/api/admin/proposals/_apply.ts`,
`originStamp` in `functions/_lib/bundle-origin.ts`), on the **node** and on each **edge** the bundle creates. An
`add-edge` stamps only an edge it creates, never one that was already there. A bundle cannot set these itself.
They name no Sanity id and no Sanity `_rev`: the Sanity sync's bundles stamp nothing.

| Property        | From a bundle of | Meaning                                                                                          |
|-----------------|------------------|--------------------------------------------------------------------------------------------------|
| `originOutline` | an outline       | Slug of the outline the entity was made from.                                                    |
| `originSha`     | an outline       | Hash of the outline's text (`outlineContentSha`) the bundle was made from: the version.          |
| `originBundle`  | outline, package | The bundle that created it.                                                                      |
| `originSection` | an outline       | The section the entity came from, when the payload named one.                                    |
| `importedFrom`  | a package        | The source ref (`<site><path>`, `sourceRefText`) of the entity in the archive it came from: how a later import finds it again. |

«Everything outline O produced» is `MATCH (n) WHERE n.originOutline = $slug` (and the same on edges); what was made
from an older version of the text is `n.originSha <> <the hash of the text now>`. These stamps describe this
archive's own history, so a package never carries them (`isBridgeProp`, `BUNDLE-FORMAT.md`).

### Publication state — `state` (#372)

Every entity that has a page of its own carries `state`: `'published'` (visitors see it) or `'draft'` (only editors and
admins do). The kinds: `Person`, `Organization`, `Unit`, `Operation`, `Incident`, `Location`, `Station`, `Transport`,
`EquipmentType`, `Source`, `Outline` and `Article`. The parts of an entity have no state of their own and are as hidden
as their owner: `Description`, the sections and cards under it, `Name`, `SlugAlias`, `CrewAssignment`, `Rank`, and every edge.

| Value       | Who sees it                      | How an entity gets it |
|-------------|----------------------------------|-----------------------|
| `published` | everyone                         | the migration for what exists; the Sanity sync for what it creates; an editor or admin publishing it |
| `draft`     | editors and admins, not visitors | an accepted proposal bundle for what it creates; an editor or admin unpublishing it (the entity leaves the public view, its edits stay as they are, with no separate copy); a duplicate (#375); an entity made in the editor at `/<kind>/new` (#513) |

- **A node without `state` counts as `published`.** The server reads `coalesce(n.state, 'published')`, so the rule is safe
  before the migration has run and for a kind the migration missed.
- **Enforced on the server, not in the browser.** A named query (`docs/NAMED-QUERIES.md`) reads `visible('n')`, which
  is `($drafts OR coalesce(n.state, 'published') = 'published')`. The server sets `$drafts` to true for an editor or admin
  and nothing in a request can change it. The old free-form `/api/neo4j/query` enforced nothing; it is gone (#382) and answers `410`, so no request can run its own Cypher.
- **Who may publish and unpublish:** editors and admins (`docs/PROJECT.md`, *User roles*). A visitor never writes.
- **The sync never overwrites it.** `scripts/sync/` writes `published` on a node it creates and leaves `state` alone on one
  that exists, so a draft made in the graph stays a draft through the nightly run.
- **A relation to a draft is not shown to visitors.** A published page has no link, row or count for a draft on the other
  end: every read applies `visible()` to **both ends** of a relation, so a draft leaves no trace on a published page
  (no placeholder, no «hidden» number), and a count never includes what its list leaves out. Editors and admins see the
  relation, marked as a draft (#373). Not yet covered: a link inside a description's text to a draft, which a visitor
  would follow to a page that is not found (#374).
- **Not the verification state.** `state` is also a property of edges (`RANK`, `HELD_RANK`, `STATIONED_AT`, `CREW_OF`,
  `PARTICIPATED_IN`, `MEMBER_OF`, …) and of `CrewAssignment`, where it says how sure the archive is (`candidate`, `verified`,
  `imported`), and `<field>_state` does the same for one property. That is a different thing: it never hides anything. The
  draft rule belongs on **entity nodes only**; `visible()` on an edge or on a `CrewAssignment` would hide every `verified` row
  from visitors.

### Attribute vs node rule

**Anything with its own source or lifecycle is a node. Pure scalar values stay as properties.**

A person's `birthDate` is a property. A person's *rank* is a node (`(:Person)-[:RANK]->(:Rank)`, with an optional `HELD_RANK` history) because it has its own source and time bounds.

---

## Node reference

Each section: identity · scalar properties · outbound relationships · inbound relationships · legacy properties awaiting migration.

### Person

**Identity**: `slug` · **Display**: `canonicalName`
**Properties**: `birthDate`, `deathDate`, `status`, `serviceClass`, `nationality`, `home`, `secretName`, `names[]`

Vocabularies:
- `status` ∈ `survived | KIA | MIA | deceased | unknown`
- `serviceClass` ∈ `military | civilian | unknown`
- `names[]` items: `{value, type, language, period, sourceRef}` where `type` ∈ `birth | service | code | nick | post-war | …`

**Outbound:**

| Edge                  | To                                        | Properties                                            |
|-----------------------|-------------------------------------------|-------------------------------------------------------|
| `MEMBER_OF`           | `Unit` \| `Organization`                  | `role, description, sourceRefs[], startDate, endDate, order` |
| `RANK`                | `Rank`                                    | `state, sourceRef` — exactly one: the rank the person is known by (PERSON-RANKS.md) |
| `HELD_RANK`           | `Rank`                                    | `id, from, to, acting, sourceRefs, state` — rank history, 0..n; partial dates |
| `HAS_RANK_NOTE`       | `Description`                             | per history entry — `Description.rankEntryId` = the edge's `id`, then `ABOUT_RANK` |
| `INVOLVED_IN`         | `Incident`                                | `role, outcome, order`                                |
| `PARTICIPATED_IN`     | `Operation`                               | `role, startDate, endDate, order`                     |
| `STATIONED_AT`        | `Location` \| `Station`                  | `id, role, startDate, endDate, state, sourceRef, sourceRefs` — one edge per stay (docs/PERSON-STATIONED-AT.md) |
| `ATTENDED`            | `Unit {type:"course"}`                    | `startDate, endDate, passed, order` — course attendance; the first three may be null, dates are partial (`YYYY`, `YYYY-MM`, `YYYY-MM-DD`), `passed` is a boolean; `order` is the place in the course (the enrolment order) |
| `CREW_OF`             | `Transport`                               | `id, role, startDate, endDate, state, sourceRef` — one edge per stint; `role` is a `Role` key of the `crew` scope (ROLES.md); partial dates |
| `BORN_AT`             | `Location`                                | —                                                     |
| `HOME_AT`             | `Location`                                | —                                                     |
| `HAS_CONTENT`         | `Description`                             | sections                                              |
| `HAS_MEMBERSHIP_NOTE` | `Description`                             | relation-scoped — note then `ABOUT_UNIT` to the Unit  |
| `HAS_ATTENDANCE_NOTE` | `Description`                             | relation-scoped — note then `ABOUT_UNIT` to the course |
| `HAS_INCIDENT_NOTE`   | `Description`                             | relation-scoped — note then `ABOUT_INCIDENT`          |
| `HAS_OPERATION_NOTE`  | `Description`                             | relation-scoped — note then `ABOUT_OPERATION`         |
| `HAS_STATIONED_NOTE`  | `Description`                             | per stay — `Description.stayId` = the edge's `id`, then `ABOUT_PLACE` |

**Rules:**
- Every `Person` MUST have exactly one `RANK` edge (the rank they are known by). The default is `Rank{canonicalName:"Menig"}` (tier 1) with `sourceRef = 'sanity-migration:person:<id>:default:menig-soldier-baseline'`. The `HELD_RANK` history is optional.
- `MEMBER_OF` typically points at the most-specific Unit; parent Units/Orgs are reached via `PART_OF` traversal.
- `ATTENDED` is course attendance and is kept apart from membership: its target is always a `Unit {type:"course"}` (the editors skip any other unit). It is written as a whole set from either side (`PATCH /api/admin/person/:slug/attendances`, `PATCH /api/admin/unit/:slug/attendees`), as a difference (`saveEdgeSet`): an attendance that stays keeps its edge and its `order`. The note for one attendance is keyed by the course (`PATCH /api/admin/person/:slug/attendance-note/:unitSlug`), so it survives a replace.

---

### Organization

**Identity**: `slug` · **Display**: `canonicalName`
**Properties**: `formalName`, `abbreviation`, `sortingName`, `color`, `country`, `foundedDate`, `dissolvedDate`, `type`, `names[]`

`type` (free text, common values): `allied-agency | military-branch | civilian-network | government | partner | …`

Top-level institutional entities: SOE, RAF, Milorg, Hæren, Marinen, government agencies, partners.

**Outbound:**

| Edge            | To             | Properties                       |
|-----------------|----------------|----------------------------------|
| `PART_OF`       | `Organization` | rare — sub-agency within a larger |
| `BASED_AT`      | `Location`     | —                                |
| `HAS_CONTENT`   | `Description`  | sections                         |
| `HAS_IMAGE`     | `Source`       | gallery                          |
| `REFERENCED_IN` | `Source`       | external links                   |

**Inbound:**
- `(:Unit)-[:PART_OF]->(o)`
- `(:Operation)-[:ORCHESTRATED_BY]->(o)`

**Relation-scoped notes** (annotates a specific pair):

```
(o)-[:HAS_MEMBER_UNIT_NOTE]->(:Description)-[:ABOUT_UNIT]->(:Unit)
```

---

### Unit

**Identity**: `slug` · **Display**: `canonicalName`
**Properties**: `formalName`, `type`, `color`, `country`, `foundedDate`, `dissolvedDate`, `names[]`. Course-typed units add: `courseLetter`, `startDate`, `studentCount`, `missingCount`, `targetGroup`, `order`.

`type` controlled vocabulary (extensible): `company | troop | team | patrol | squadron | flotilla | cell | district | course | …`

Formations / sub-groups: Kompani Linge, KP F, Eksportgrupper, MTB squadrons, Milorg D11–D40, training cohorts.

**Outbound:**

| Edge            | To                              | Properties                                                                        |
|-----------------|---------------------------------|-----------------------------------------------------------------------------------|
| `PART_OF`       | `Unit` \| `Organization`        | `role, description, order, sourceRefs[]`                                          |
| `BASED_AT`      | `Location`                      | —                                                                                 |
| `COVERS`        | `Location`                      | for districts with a geographic scope                                             |
| `HAS_CONTENT`   | `Description`                   | sections                                                                          |
| `HAS_IMAGE`     | `Source`                        | gallery                                                                           |
| `REFERENCED_IN` | `Source`                        | external links                                                                    |

`PART_OF.role` ∈ `administrative | operational | sponsor | parent`

**Inbound:**
- `(:Person)-[:MEMBER_OF]->(u)`
- `(:Unit)-[:PART_OF]->(u)` — nested sub-units
- `(:Person)-[:ATTENDED]->(u)` — when `u` is a course
- `(:CourseOverview)-[:HAS_COURSE]->(u)` — when `u` is a course
- `(:Operation)-[:ORCHESTRATED_BY]->(u)` (rare)

**Rules:**
- A Unit MAY have several `PART_OF` edges with different `role`s for dual reporting lines (e.g. KP F admin→HOK, operational→SOE).
- The legacy `District` label is **dissolved**: districts are `Unit{type:"district"}` with `COVERS Location[]`. Do not introduce a `District` label.
- Course units (`type:"course"`) carry the additional course-specific properties listed above.

**Legacy:** `(d:Description)-[:ABOUT]->(:Unit)` from the sanity-outline-migration. Migration target: convert to `(:Unit)-[:HAS_CONTENT]->(:Description)`.

---

### CourseOverview

**Identity**: `slug` · **Display**: `canonicalName`
**Properties**: `sourceRefs[]`

A named collection of courses with its own description, e.g. the courses of Kompani Linge 1941–45. It only holds courses: people attend the courses, never the overview. It is a node of its own and **not** a `Unit`: a unit is a formation, and `PART_OF` carries the membership traversals. A course is already `PART_OF` its unit; being listed in an overview is a different relation.

Nothing that can be derived is stored: the number of courses, the totals of students and missing, the date range and the list of participants are read from the courses.

**Outbound:**

| Edge            | To                        | Notes                                                               |
|-----------------|---------------------------|---------------------------------------------------------------------|
| `HAS_COURSE`    | `Unit {type:"course"}`    | 0..n per course (a course may be in several overviews); no edge properties — courses sort by their own `order` |
| `HAS_CONTENT`   | `Description`             | sections, in order; `Description.id` = `desc:courseoverview:<slug>:<order>` |
| `HAS_IMAGE`     | `Source`                  | gallery                                                             |
| `REFERENCED_IN` | `Source`                  | external links                                                      |

**Rules:**
- No short `summary` property: the description is `Description` nodes only (see *Description model*).
- Route `/kursoversikt/:slug`; entity id `CourseOverview:<slug>`.

---

### Operation

**Identity**: `slug` · **Display**: `canonicalName` (or `codeName` for purely-coded operations)
**Properties**: `codeName`, `objective`, `startDate`, `endDate`, `status`, `color`, `names[]`

`status` ∈ `planned | active | completed | terminated | abandoned | unknown`

Operations are journeys / missions / campaigns: they have an orchestrator, participants from various units, and (often) directional from→to start and end points. Incidents are the point-in-time events that happen during them.

**Outbound:**

| Edge                                    | To             | Properties                                            |
|-----------------------------------------|----------------|-------------------------------------------------------|
| `ORCHESTRATED_BY`                       | `Organization` | multi — orgs running the op                           |
| `ENDED_BY`                              | `Incident`     | when termination *is* an incident                     |
| `RELATED_TO {kind:'contains'}`          | `Incident`     | multi — enkeltepisoder under operasjonen              |
| `RELATED_TO {kind:'contains'}`          | `Operation`    | multi — deloperasjoner                                |
| `FROM`                                  | `Location`     | single — departure                                    |
| `TO`                                    | `Location`     | single — arrival                                      |
| `FROM_STATION`                          | `Station`      | single — base of departure                            |
| `TO_STATION`                            | `Station`      | single — base of arrival                              |
| `HAS_CELL`                              | `Location`     | `cellType, role, startDate, endDate`                  |
| `HAS_CONTENT`                           | `Description`  | sections                                              |

`HAS_CELL.cellType` controlled vocabulary: `HQ | amøbe | bi-celle | depot | …`

**Inbound:**
- `(:Operation)-[:RELATED_TO {kind:'contains'}]->(o)` — parent campaign (single in practice)
- `(:Person)-[:PARTICIPATED_IN {order}]->(o)` — multi; `order` is the editor's 1-based position in the people list, read `coalesce(r.order, 999), name`
- `(:Unit)-[:PARTICIPATED_IN]->(o)` — multi, units involved regardless of orchestrator (RAF squadrons, Norwegian patrols, Wehrmacht pursuers)

**Demote rules** — `PATCH /api/admin/event/:slug/kind` to `incident` blocks (409) if the Operation has any `ORCHESTRATED_BY` org or `(:Unit)-[:PARTICIPATED_IN]->` edges, since incidents don't carry these. Body `{force:true}` strips them in one transaction. Future extension: same blocker check for `FROM/TO/FROM_STATION/TO_STATION`.

---

### Incident

**Identity**: `slug` · **Display**: `title` (or `canonicalName`)
**Properties**: `date`, `time`, `type`, `outcome`, `outcomeReason`

`type` controlled vocabulary (extensible): `drop | arrest | sabotage | meeting | escape | crash | death | transport | …`

The "what happened" node. Point-in-time, single-place. Org/Unit context is **not** carried as direct edges — derived via parent operation, related people (`MEMBER_OF` walks), or related incidents.

**Outbound:**

| Edge                            | To              | Properties                          |
|---------------------------------|-----------------|-------------------------------------|
| `RELATED_TO {kind:'contains'}`  | `Incident`      | multi — sub-incidents               |
| `AT`                            | `Location`      | single — where it happened          |
| `AT_STATION`                    | `Station`       | single — radio station, airfield, etc. |
| `USED`                          | `Transport`     | `role, order`                       |
| `USED`                          | `EquipmentType` | `quantity, role`                    |
| `SOURCED_FROM`                  | `Source`        | provenance                          |
| `HAS_IMAGE`                     | `Source`        | gallery                             |

**Inbound:**
- `(:Operation)-[:RELATED_TO {kind:'contains'}]->(i)` — parent operation (single in practice)
- `(:Incident)-[:RELATED_TO {kind:'contains'}]->(i)` — parent incident
- `(:Person)-[:INVOLVED_IN {order}]->(i)` — participants; `order` as on `PARTICIPATED_IN`
- `(:Operation)-[:ENDED_BY]->(i)`

---

### Event hierarchy edge — `RELATED_TO`

A single edge type carries every Incident↔Operation containment relation. The `kind` property reserves the slot for richer semantics later (`'related'`, `'precedes'`, `'caused'`).

**Direction is always container → child**, regardless of the labels on either end:

| Edge                                                          | Meaning                                       |
|---------------------------------------------------------------|-----------------------------------------------|
| `(:Operation)-[:RELATED_TO {kind:'contains'}]->(:Incident)`   | enkeltepisoder under operasjonen              |
| `(:Operation)-[:RELATED_TO {kind:'contains'}]->(:Operation)`  | deloperasjoner                                |
| `(:Incident)-[:RELATED_TO {kind:'contains'}]->(:Incident)`    | underhendelser                                |

**Why one edge:** kind flips (`PATCH /event/:slug/kind`) become a pure label rename. Edges survive untouched — no rewrites, no illegal-combo blockers on the hierarchy. Replaces the earlier `PART_OF` (same-kind) + `OCCURRED_IN` (cross-kind) split.

Migration: `scripts/migrations/migrate-related-to.cypher` rewrites legacy edges; `scripts/migrations/migrate-incident-at.cypher` collapses Incident's directional `FROM`/`TO` into `AT`/`AT_STATION` (FROM wins when both exist).

---

### Event (legacy)

The pre-Round-3 import label. Currently coexists with `Incident`:
- `Event` nodes (~2156, from the Sanity `event` type import).
- `Incident` nodes (Round-3+, structured with the new model).

**Status: deprecated.** New nodes MUST be `Incident`. Existing `Event` nodes remain queryable until consolidated.

**Edges (legacy, still active):**

| Edge                       | To                | Notes                                            |
|----------------------------|-------------------|--------------------------------------------------|
| `DEPARTED_FROM_STATION`    | `Station`         | flight events                                    |
| `ARRIVED_AT_STATION`       | `Station`         | flight events                                    |
| `DEPARTED_FROM_LOCATION`   | `Location`        | non-station departures                           |
| `ARRIVED_AT_LOCATION`      | `Location`        | non-station arrivals                             |
| `USED`                     | `Transport`       | aircraft / vessel used; `order` is the editor's 1-based position, read `coalesce(r.order, 999), name` |
| `RESULTED_IN`              | `Station`         | outcome — historic, sparse                       |

Migration target: `Event` → `Incident`, normalize `DEPARTED_FROM_STATION` → `FROM`, `ARRIVED_AT_STATION` → `TO`, drop `RESULTED_IN`.

---

### Location

**Identity**: `slug` · **Display**: `canonicalName`
**Properties**: `coordinates` (or `lat` + `lng`), `type`, `country`, `names[]`

`type` controlled vocabulary (extensible): `city | village | farm | building | mountain | coastal | …`

**Outbound:**

| Edge     | To         | Properties |
|----------|------------|------------|
| `WITHIN` | `Location` | hierarchy  |

**Inbound:**
- `(:Operation)-[:HAS_CELL]->(l)` `{cellType}`
- `(:Operation)-[:FROM|TO]->(l)` — single each, journey endpoints
- `(:Incident)-[:AT]->(l)` — single, where it happened
- `(:Unit)-[:BASED_AT|COVERS]->(l)`
- `(:Person)-[:BORN_AT|HOME_AT]->(l)`

---

### Station

**Identity**: `slug` · **Display**: `canonicalName` (legacy `title` on un-migrated nodes)
**Properties**: `category` (`training` | `base` | `airfield` | `other`; unset until someone sets it), `type` (free text, shown as *Funksjon* — `Airfield`, `MTB base`, `SOE Training School`, `Research and Development`, …), `lat`, `lng`, `activeFrom`, `activeTo`, `sourceRefs[]`

`sourceRefs[]` is one list for the whole station — what backs its facts (name, category, coordinates, dates): `<source-id>#page:A163`, same shape as on STATIONED_AT. Per-fact sources are not kept; a name has its own.

`category` is the one controlled value, set in the editor (Skole / Base / Flyplass / Annet). An airfield is a station like any other, with its own category (sea plane bases too). It only suggests a default role when a person is linked to the station (docs/PERSON-STATIONED-AT.md); the link's own role decides where the person is shown. The editor suggests a category from the free-text `type` (`src/utils/stationCategory.ts`) but never sets it by itself — the type is wrong for some stations (Stn. VIII is typed "SOE Training School", but was an R&D workshop).

**Outbound:**

| Edge            | To       | Properties           |
|-----------------|----------|----------------------|
| `HAS_CONTENT`   | `Description` | sections        |
| `HAS_NAME`      | `Name`   | other names (former, later, alias) |
| `HAS_IMAGE`     | `Source` | gallery              |
| `REFERENCED_IN` | `Source` | external links       |
| `EXTRACTED_FROM`| `Source` | provenance (legacy)  |

**Inbound:**
- `(:Person)-[:STATIONED_AT]->(s)`
- `(:Operation)-[:FROM_STATION|TO_STATION]->(s)` — single each
- `(:Incident)-[:AT_STATION]->(s)` — single
- `(:Event)-[:DEPARTED_FROM_STATION|ARRIVED_AT_STATION]->(s)` (legacy)

**Legacy properties not yet migrated:**

| Property                                                | Migration target                                                              |
|---------------------------------------------------------|-------------------------------------------------------------------------------|
| `description` (free text string)                        | → `(s)-[:HAS_CONTENT]->(:Description)` with the body Portable-Text'd          |
| `links` (JSON string of `[{title, link}]`)              | → `(s)-[:REFERENCED_IN]->(:Source)` per link                                  |
| `title` (display)                                       | → `canonicalName`                                                             |
| `sanityId` (only key on un-migrated nodes)              | → `slug` populated from the Sanity slug field                                 |


---

### Tombstone

An entity an editor deleted into the trash (#519, docs/TRASH.md). One small node, so a slug and a Sanity id stay claimed while the entity is gone; the content is in R2, not here.

**Identity**: `label` + `slug` · **Properties**: `kind` (the URL kind), `route` (the address space, null for a kind with no page of its own), `sanityId` (when the entity had one), `deletedAt`, `at` (the snapshot's stamp), `purged`.

- While `purged` is false the slug is held: `slugClaim` answers like for an alias, so nothing can be created or renamed onto it and a restore always fits.
- The syncs skip a `sanityId` that has a tombstone (`scripts/lib/tombstones.ts`); without it the nightly run would create the entity again.
- Restoring deletes the tombstone. Deleting for good marks it `purged`, or removes it when there is no `sanityId`. It goes with the syncs at the Sanity cutover.

---

### SlugAlias

**Identity**: `route` + `slug` (unique together; constraint `slug_alias_route_slug`, `scripts/migrations/add-slug-alias-constraint.cypher`)
**Properties**: `route` (the address space: `/events/`, `/person/`, `/map/`, … from `KIND_ROUTES`), `slug` (the old slug), `kind` (the label the entity had when it was renamed), `createdAt`

The old slug of a renamed page (#96). A node of its own and not a property of the entity, so the entity and the Sanity sync diff stay clean.

**Outbound:** `(:SlugAlias)-[:ALIAS_OF]->(n)` — straight at the entity, never at another alias (renaming twice gives two aliases, no chain).

**Rules:**
- Written by the rename helper (`functions/_lib/slug-rename.ts`: the event editor, and a `set-props` on `slug` in an accepted bundle) and by the Sanity person sync, which follows Sanity's renames. The helper works in one transaction with the new slug, the entity's own `Description` ids (`desc:<kind>:<slug>:<order>` follow the slug) and the links in descriptions that pointed at the old slug (rewritten, `src/utils/linkCheck.ts`).
- An entity that takes an old slug back drops that alias.
- A create (an editor, or `create-entity` in a bundle) refuses a slug that is an alias on its address space. The Sanity sync is the exception: Sanity decides, so a slug it hands to another person is theirs, and the alias goes.
- Deleting the entity deletes its aliases.
- The link checker treats a link to an alias as `fixable`, with the entity's current slug as the suggestion.

**Renaming in the editor (#287).** An admin changes the slug of any page that has one. An event does it with its other
fields (`PATCH /api/admin/event/<slug>`, `…/rename-preview`); every other kind has `PageSlugEditor` and
`POST /api/admin/<kind>/<slug>/rename-preview` and `/rename`. All of them ask `checkRename`
(`functions/_lib/rename-block.ts`) first, which refuses a slug that is taken and a page with something open: an undecided
bundle that changes it, and for an outline a bot job or a bundle made from it, since those name pages by slug. A decided
bundle keeps the old slug, so it no longer shows in the renamed page's proposal history. A unit's address is
`/district/<slug>`; it shares slugs with organizations (`raf`), so a link that names no kind goes to the other page.

Until the cutover Sanity is the master: a rename here can be written over by a later sync.

---

### Name

An other name of an entity — a place that was renamed, a unit with a former designation. The owner's `canonicalName` stays the one display name; a Name never repeats it. Station is the only owner so far; Person, Unit and Organization still use the older `names[]` convention (see open decision 2).

**Identity**: `id` (stable across saves) · **Display**: `value`
**Properties**: `order`, `value`, `type`, `from`, `to`, `fromAbout`, `toAbout`, `sourceRefs[]`

Vocabularies:
- `type` ∈ `former` (a name it had before `canonicalName`) | `later` (a name it got after) | `alias` (any other name it is known by)
- `from` / `to`: partial dates (`YYYY`, `YYYY-MM`, `YYYY-MM-DD`), each end optional; open means unknown or still in use. `fromAbout` / `toAbout` mark the date as approximate ("omkring"); they are only meaningful when the date is set.
- `sourceRefs[]`: evidence, same shape as on STATIONED_AT (`<source-id>#page:A163`).

**Inbound:** `(:Station)-[:HAS_NAME]->(n)`. Saved as a whole list per owner (`PATCH /api/admin/station/:slug/names`); a name keeps its `id` while it exists.

Example — STS 3 was renamed STS 47 at the same site: the Station `STS 03 Stodham Park` has `(:Name {value: 'STS 47', type: 'later'})`.

---

### CrewAssignment

Who served on a transport during one Operation or Incident (#462). A node, because it joins three things.

**Identity**: `id` (UUID) · **Properties**: `role` (`Role` key of the `crew` scope, or null), `order` (1-based place in that transport's crew list on that event), `state`, `sourceRef`

- `(:Person)-[:SERVED_AS]->(a)`
- `(a)-[:ON_EVENT]->(:Operation|Incident)`
- `(a)-[:ABOARD]->(:Transport)`

**Rules** (`functions/_lib/event-crew.ts`):
- It holds only while the person is among the event's people (`PARTICIPATED_IN` / `INVOLVED_IN`) and the event `USED` the transport. Assigning crew adds the person to the event's people; removing the assignment leaves them there.
- Every write that removes one of those links, or deletes one of the three nodes, runs `DROP_STRAY_CREW` (`functions/_lib/event-crew-cypher.ts`): the editors, bundle apply and the event sync.
- Nothing stores a slug, so a rename needs nothing.

---

### Transport

**Identity**: `slug` · **Display**: `canonicalName` (legacy `name` on un-migrated nodes)
**Properties**: `unit`, `regser`, `reserve`, `kind` (`aircraft` | `vessel`, #458)

Aircraft, fishing boats, MTBs, support craft.

**Outbound:**

| Edge            | To             | Properties          |
|-----------------|----------------|---------------------|
| `HAS_CONTENT`   | `Description`  | sections            |
| `HAS_IMAGE`     | `Source`       | gallery             |
| `REFERENCED_IN` | `Source`       | external links      |
| `EXTRACTED_FROM`| `Source`       | provenance (legacy) |

**Inbound:**
- `(:Person)-[:CREW_OF {role, startDate, endDate}]->(t)` — one edge per stint; `role` is a `Role` key of the `crew` scope. The role is checked against the transport's `kind`, see **Crew-role validation** under cross-cutting conventions.
- `(:Event)-[:USED {order}]->(t)` — `order` is the position in the event's list of transport
- `(:CrewAssignment)-[:ABOARD]->(t)` — crew on one event, see **CrewAssignment**. `CREW_OF` is the regular crew only.

**Legacy properties not yet migrated:**

| Property                                | Migration target                                                                       |
|-----------------------------------------|----------------------------------------------------------------------------------------|
| `type` (free text — `Bomber`, `MTB`, …) | stays free text; `kind` (aircraft or vessel) is guessed from it, see **Crew-role validation**. A `VesselClass` mapping is not built. |
| `description` (free text string)        | → `(t)-[:HAS_CONTENT]->(:Description)`                                                 |
| `links` (JSON `[{title, link}]`)        | → `(t)-[:REFERENCED_IN]->(:Source)` per link                                           |
| `name` (display)                        | → `canonicalName`                                                                      |

---

### VesselClass

**Not built.** #458 chose `Transport.kind` and `Role.kinds` instead (see **Crew-role validation**); this is the design to come back to if a role needs a rule narrower than aircraft or vessel.

The hierarchical taxonomy of vessel kinds. `Transport` instances classify into a class via `OF_CLASS`; `CrewRole` declares which classes it's legal on via `APPLIES_TO_CLASS`. Two parallel roots — no global "vehicle" parent.

**Identity**: `slug` · **Display**: `canonicalName`
**Properties**: `description` (short, what the class covers)

**Outbound:**

| Edge      | To            | Notes                                                       |
|-----------|---------------|-------------------------------------------------------------|
| `PART_OF` | `VesselClass` | same-kind nesting only — taxonomy parent (e.g. `heavy-bomber → bomber → aircraft`) |

**Inbound:**
- `(:Transport)-[:OF_CLASS]->(c)`
- `(:CrewRole)-[:APPLIES_TO_CLASS]->(c)`
- `(:VesselClass)-[:PART_OF]->(c)` — child classes

**Seed taxonomy** (extend lazily as Transport instances appear):

```
aircraft
  ├─ bomber
  │    ├─ heavy-bomber       ← Halifax, Stirling, Lancaster
  │    └─ light-bomber       ← Mosquito, Hudson
  ├─ fighter                 ← Spitfire, Hurricane, Mustang
  ├─ transport-aircraft      ← Dakota
  ├─ flying-boat             ← Catalina, Sunderland
  └─ liaison                 ← Lysander

vessel
  ├─ fishing-boat            ← MK ARTHUR, Shetland Bus craft
  ├─ mtb                     ← MTB squadrons
  ├─ submarine               ← rare, allied insertion
  └─ merchant                ← if cargo movement is in scope
```

**Rules:**
- `PART_OF` is same-kind only (matches Unit/Org/Operation convention).
- A `Transport` MUST have exactly one `OF_CLASS` edge (it's the most specific applicable class — broader matches come from the `PART_OF*0..` walk).
- Seed extensibility: Jan can add new classes via admin; the class only needs `slug`, `canonicalName`, and a `PART_OF` parent (or null for a new root).

---

### Source

**Identity**: `id` (synthetic — `urn-nbn-…`, `youtube:…`, `archive:…`, `sanity:…`, `img:sanity:<asset-ref>`, etc.) · **Display**: `title` or `url`
**Properties**: `type`, `publishedDate`, `identifier` (URN:NBN, archive callsign, etc.), `url`, `domain`, `nbBacked`, `authorsFreeText`, `license`, `attribution`, `sanityAssetRef` (photographs), `kind` (photographs)

`type` controlled vocabulary: `book | archive | report | interview | newspaper | photograph | document | manual | rank-table | correspondence | editorial | artifact`

`nbBacked` (boolean) — Nasjonalbiblioteket-hosted (sorts first in UI link lists).

**Outbound:**

| Edge          | To       | Notes                                |
|---------------|----------|--------------------------------------|
| `AUTHORED_BY` | `Person` | when author is in graph              |

**Inbound (commonly read):**
- `(:Description)-[:CITES]->(s)` — inline footnote
- `(:Description)-[:SOURCED_FROM]->(s)` — section attribution
- `(:Description)-[:FROM]->(s)` — legacy ABOUT shape
- `(any)-[:HAS_IMAGE]->(s)`
- `(any)-[:REFERENCED_IN]->(s)`
- `(any)-[:EXTRACTED_FROM]->(s)` — Sanity-import provenance

**Licensing rule:** citation alone (no reuse) doesn't require `license`. Reuse requires both `license` and `attribution` populated.

---

### Outline

**Identity**: `slug` · **Display**: `canonicalName` (legacy `title` on un-migrated nodes)
**Properties**: `provenance` (where the document originated — `oss-hq-memo`, `soe-report`, `lokalhistoriewiki`, `wikipedia`, …); `archivedAt`, `archivedReason`, `absorbedSha`, `absorbedBundle` (set when a bundle made from the outline is fully accepted: the hash of the text it was made from, and the bundle)

A full source document — OSS memos, SOE reports, articles, scanned correspondence — kept as a first-class node rather than exploded into facts. Outlines are the **source material** the proposal pipeline reads to generate edits against entity nodes.

**Outbound:**

| Edge            | To       | Notes                                                                  |
|-----------------|----------|------------------------------------------------------------------------|
| `HAS_CONTENT`   | `Description` | the full document body (sections preserve the original structure) |
| `HAS_IMAGE`     | `Source` | gallery photos extracted from the outline                              |
| `REFERENCED_IN` | `Source` | external links cited in the outline                                    |
| `MENTIONS`      | `Person` \| `Operation` \| `Unit` \| `Station` \| `Transport` \| `Location` | named-entity references inside the document body |

**Inbound:**
- `(:Person|Unit|Operation|…)-[:USES_OUTLINE]->(o)` — manual attachment by Jan. v1: manual-only; selector-based auto-attach is deferred.

**Rules:**
- The outline node is **never written to by the bot pipeline** — Claude-generated proposals always target the entities the outline informs, not the outline itself. (Jan can still edit outlines manually through admin; "read-only" applies to the bot path, not to human editing.)
- Two informal subtypes (captured via `provenance`):
  - *Unit-shaped outlines* — already absorbed into `Unit` nodes during round-2/round-3 migration; the `Outline` node is retained for traceability.
  - *Documentary outlines* (memos, reports, articles) — the SEPALS-SFHQ case; lives entirely as an `Outline` node + `HAS_CONTENT` body + `MENTIONS` edges.

**Legacy properties not yet migrated** (Sanity import retains them on the node):

| Property                                              | Migration target                                                       |
|-------------------------------------------------------|------------------------------------------------------------------------|
| `description` (Portable Text array on the document)   | → `(o)-[:HAS_CONTENT]->(:Description)` per block-group                 |
| `gallery` (Sanity asset refs)                         | → `(o)-[:HAS_IMAGE]->(:Source {kind: 'photograph'})` per item          |
| `links` (JSON `[{title, link}]`)                      | → `(o)-[:REFERENCED_IN]->(:Source)` per link                           |
| `people` (Sanity refs)                                | → `(o)-[:MENTIONS]->(:Person)` per ref                                 |
| `title` (display)                                     | → `canonicalName`                                                      |
| `sanityId`                                            | → `slug` populated from Sanity slug field                              |

---

### Description

**Identity**: `id` (`desc:<kind>:<slug>:<order>` for HAS_CONTENT; arbitrary IDs on legacy ABOUT-stack)
**Properties**: `order`, `content` (JSON-stringified Portable Text). Legacy ABOUT-stack only: `recordedDate`, `author`.

**Outbound:**

| Edge              | To            | Properties     |
|-------------------|---------------|----------------|
| `CITES`           | `Source`      | `inline: bool` |
| `SOURCED_FROM`    | `Source`      | —              |
| `FROM`            | `Source`      | legacy ABOUT shape |
| `MENTIONS`        | (any)         | inline @-tags  |
| `RESPONDS_TO`     | `Description` | corrections    |
| `ABOUT`           | (any)         | legacy ABOUT shape |
| `ABOUT_UNIT`      | `Unit`        | relation-scoped notes (paired with `HAS_MEMBERSHIP_NOTE` and `HAS_ATTENDANCE_NOTE` from Person, `HAS_MEMBER_UNIT_NOTE` from Organization) |
| `ABOUT_INCIDENT`  | `Incident`    | relation-scoped notes (paired with `HAS_INCIDENT_NOTE` from Person) |
| `ABOUT_OPERATION` | `Operation`   | relation-scoped notes (paired with `HAS_OPERATION_NOTE` from Person) |

**Inbound:**
- `(any)-[:HAS_CONTENT {order}]->(d)` — the canonical pattern
- `(:Person)-[:HAS_MEMBERSHIP_NOTE|HAS_INCIDENT_NOTE|HAS_OPERATION_NOTE|HAS_ATTENDANCE_NOTE]->(d)` — person-scoped notes
- `(:Organization)-[:HAS_MEMBER_UNIT_NOTE]->(d)` — org-scoped notes about a member unit

**Rules:**
- **A Description never outlives what it belongs to.** Deleting an entity (`delete-entity`, `_apply.ts` `deleteOwnedStatement`) deletes, in the same transaction: the Descriptions it points at with `HAS_CONTENT` or a relation note (`HAS_MEMBERSHIP_NOTE`, `HAS_INCIDENT_NOTE`, `HAS_OPERATION_NOTE`, `HAS_STATIONED_NOTE`, `HAS_RANK_NOTE`, `HAS_ATTENDANCE_NOTE`, `HAS_MEMBER_UNIT_NOTE`); its `Name` nodes (`HAS_NAME`); and the relation notes on other entities whose `ABOUT*` edge ends at it, when it is the note's only subject (the relation is deleted with the entity, so the note has nothing to be about). Shared nodes (`Source`, `Rank`, images, other entities) and Descriptions that only `MENTIONS` or `CITES` it stay.
- **Orphans** (a Description with no connection at all, left by deletes before #187) are found with:

```cypher
MATCH (d:Description) WHERE NOT (d)--() RETURN d.id, d.content
```

---

### Rank

**Identity**: `canonicalName` scoped within `IN Organization` · **Display**: `canonicalName`, `abbreviation`
**Properties**: `tier` (numeric), `names[]` (variant spellings + languages)

**Outbound:**

| Edge            | To             | Notes                                           |
|-----------------|----------------|-------------------------------------------------|
| `IN`            | `Organization` | issuing service (Hæren, RAF, Marinen…)          |
| `EQUIVALENT_TO` | `Rank`         | cross-service mapping                           |
| `DEFINED_BY`    | `Source`       | rank tables, manuals                            |
| `DEPICTED_IN`   | `Source`       | insignia photos                                 |

**Inbound:**
- `(:Person)-[:RANK]->(r)` `{state, sourceRef}` — the known rank
- `(:Person)-[:HELD_RANK]->(r)` `{id, from, to, acting, sourceRefs, state}` — history

**Rule:** `Menig` (tier 1) is the default issued to every Person without an observed rank.

---

### CrewRole

**Not built.** Crew roles are `Role` nodes of the `crew` scope (`docs/ROLES.md`), with `kinds` for the transport kinds they fit; this is the fuller design.

The controlled vocabulary of vessel crew positions. Promoted from a string-on-edge to a node so role definitions can be cited, can carry language variants, and can declare which vessel classes they're legal on.

**Identity**: `slug` · **Display**: `canonicalName`, `abbreviation`
**Properties**: `description`, `service` (free text — `RAF`, `SOE`, `Marinen`, `Hæren`, `civilian`, …), `names[]` (variant spellings + languages)

**Outbound:**

| Edge                | To             | Notes                                                                |
|---------------------|----------------|----------------------------------------------------------------------|
| `APPLIES_TO_CLASS`  | `VesselClass`  | declares legality on a class — propagates to subclasses via `PART_OF*0..` |
| `IN`                | `Organization` | issuing service when role is service-scoped (RAF, SOE, Marinen, …)   |
| `EQUIVALENT_TO`     | `CrewRole`     | cross-service mapping (`WOp/AG` ↔ Norwegian equivalent)              |
| `DEFINED_BY`        | `Source`       | role glossaries, RAF Museum references, Guhnfeldt etc.               |
| `DEPICTED_IN`       | `Source`       | photos showing the role                                              |

**Inbound:**
- `(:Person)-[:CREW_OF {role: <slug>}]->(:Transport)` — `role` is the CrewRole `slug`, validated at write-time (see Crew-role validation).

**Seed vocabulary** (from `crew-roles` memory; extend lazily):

| Slug                 | Service     | Applies to (most-specific class) |
|----------------------|-------------|----------------------------------|
| `pilot`              | RAF, SOE    | `aircraft`                       |
| `co-pilot`           | RAF, SOE    | `aircraft`                       |
| `navigator`          | RAF, SOE    | `aircraft`                       |
| `bomb-aimer`         | RAF         | `bomber`                         |
| `wireless-operator`  | RAF, SOE    | `aircraft`, `vessel`             |
| `air-gunner`         | RAF         | `bomber`, `fighter`              |
| `flight-engineer`    | RAF         | `heavy-bomber`                   |
| `dispatcher`         | SOE         | `aircraft` (special-duties variants) |
| `skipper`            | civilian, Marinen | `vessel`                   |
| `mate`               | civilian, Marinen | `vessel`                   |
| `engineer`           | civilian, Marinen | `vessel`                   |
| `seaman`             | civilian, Marinen | `vessel`                   |
| `cook`               | civilian, Marinen | `vessel`                   |
| `passenger`          | —                 | `aircraft`, `vessel`       |

**Rules:**
- `CREW_OF.role` MUST resolve to a CrewRole `slug`. Free-text strings are rejected at the editor boundary.
- Service-scoping (`IN Organization`) is descriptive, not constraining — a role can apply across services if the historical record warrants.
- Spelling variants (Norwegian `flyger` for `pilot`, `WOp/AG` combined form, etc.) live in `names[]` with language tags, not as separate roles.

---

### EquipmentType

**Identity**: `slug` · **Display**: `canonicalName`
**Properties**: `type`, `subtype`, `country`, `period`, `names[]`

`type` controlled vocabulary: `radio | weapon | explosive | navigation | survival | vehicle-accessory | medical | …`

Categorical (a *type* of B2 radio, not a specific museum-held instance).

**Outbound:**

| Edge          | To              | Notes                                |
|---------------|-----------------|--------------------------------------|
| `PAIRED_WITH` | `EquipmentType` | symmetric (Eureka ↔ Rebecca)         |
| `DEPICTED_IN` | `Source`        | photograph                           |
| `DEFINED_BY`  | `Source`        | manual                               |

**Inbound:**
- `(:Incident)-[:USED]->(e)` `{quantity, role}`
- `(:Operation)-[:REQUIRED]->(e)` `{quantity}`
- `(:Organization)-[:ISSUED]->(e)`
- `(:Organization)-[:CAPTURED_FROM]->(e)`

**Rule:** spelling variants (e.g. Norwegian "Rebecka" vs canonical "Rebecca") go in `names[]` with language tags, not separate nodes.

Confirmed examples in source material: **OLGA** (agent radio), **BERIT** (agent radio), **EUREKA** (ground transponder) ↔ **Rebecca** (airborne receiver).

---

### Page + Card (CMS for editable public pages)

Replaces the Sanity `home` and `aboutUs` document types at the cutover. Until then Sanity is their master: the daily page
sync writes over these cards (`SANITY-SYNC.md`, *Site pages and partners*), and a synced card carries `sanityKey`.

**Page** — Identity: `slug` · Properties: `title`, `subtitle`, `updatedAt`, `author`

**Card** — Identity: `id` · Properties: `section` (free text — typically `top` / `middle` / `bottom`), `sectionOrder` (1-based within section), `title?`, `subtitle?`, `heroImageRef?`, `type?`

`Card.type` controlled vocabulary (optional rendering hint, absent ⇒ plain text card): `hero | prose | entity-grid | activity-feed | timeline | gallery | quote`

**Edges:**

```
(p:Page)-[:HAS_CARD {order}]->(c:Card)
(c)-[:HAS_CONTENT {order}]->(d:Description)   // body
(c)-[:HAS_HERO_IMAGE]->(s:Source)             // when heroImageRef set
```

**Rule:** `section` + `sectionOrder` live on the Card, not on the `HAS_CARD` edge — moving a card between sections is a single property update, not a tree rewrite.

---

### Comment

Internal discussion / draft notes captured during migration. Not surfaced in production reads. Migration scripts may write these but the live data model treats them as sidecar.

---

### Activity

Homepage / activity-feed entries — what changed, when, by whom. Internal feed; not source-of-truth content.

**Identity**: `id` · **Properties**: `at` (ISO timestamp), `type` ∈ `created | described | connected | sourced | verified`, `summary`, `actor`

**Outbound:**

| Edge    | To    | Notes                                  |
|---------|-------|----------------------------------------|
| `ABOUT` | (any) | polymorphic — the entity that changed  |

---

### Change

The log of entity writes (#198). One node per entity per write; it says *that* something changed, by whom and through which channel, and keeps no values. What an entity looked like is the history of #520, kept in R2.

**Identity**: `id` (a UUID; constraint `change_id`, `scripts/migrations/add-change-constraint.cypher`, which also indexes `at` and `entityId`)
**Properties**: `at` (ISO timestamp), `entityId` (`<Kind>:<slug>`, the slug **at the time**), `kind` (the label), `action` ∈ `created | edited | deleted`, `actor` (the session user's id), `actorName`, `via` ∈ `editor | bundle`, `summary` (names only: property names, `sections`, `edge:MEMBER_OF`, `kind`, `archived`, `slug`, `trash`, `restore`)

No edges. A `Change` is not attached to the entity, so it survives a delete and a move to the trash (`deleted`, summary `trash`; a restore is `created`, summary `restore`).

**Rules:**
- **One door.** Every write to an entity goes through `functions/_lib/entity-facade.ts` (`createEntity`, `updateEntity`, `deleteEntity`, or `changeStatement` for a transaction with a shape of its own: a bundle's ops, the trash, a rename). The `:Change` is the last statement of the same transaction and matches the entity, so a failed write leaves no `Change` and a write that found nothing leaves none. A Vitest scan (`functions/_lib/facade-enforcement.test.ts`) fails any server file that writes Cypher without the facade, unless the file is named there with a reason.
- **Per entity, per write.** An edit that changes nothing writes no `Change`; a save with `extra` statements names what they change. A bundle entry logs once, however many ops it holds.
- **An edge edit is logged on the end it was saved from.** Saving a unit's members logs `edge:MEMBER_OF` on the unit, not on each person; the other end has no record of it.
- **Side effects are not named.** `DROP_STRAY_CREW`, which a removed link or entity runs, deletes crew assignments with nothing to stand on, and the `Change` names only the edit that caused it.
- **A save with the same text still logs an edit** when it names sections (`sections`): the door cannot tell that the blocks are equal without reading them.
- **A rename splits the history.** `entityId` is the slug at the time, so the entries before a rename sit under the old slug. `SlugAlias` joins them when a page asks for the whole history.
- **Outside the log:** Sources (keyed by `id`), pages and cards, roles, ranks (the rank edge is logged on the person), site settings, users, the import review item. The sync (`scripts/sync/`) writes with its own scripts and logs nothing.
- **No backfill.** The log starts empty on the day it ships; nothing is reconstructed for older edits.
- **The report** that reads the log, by Norwegian day, kind and action, is `docs/ACTIVITY.md` (#199).

---

## Polymorphic edges

These edges accept any first-citizen target — readers MUST verify the label in the query:

- `Description.ABOUT *` (Person/Incident/Operation/Organization/Location/Station/Transport)
- `Description.MENTIONS *` (inline @-tags)
- `Activity.ABOUT *`
- `Person.MEMBER_OF` → Unit *or* Organization
- `Outline.MENTIONS *` (any first-citizen entity referenced in the outline body)
- `(any).USES_OUTLINE` → Outline (entity declares it draws on this source document)

---

## Open decisions

1. **Station ↔ Location merge?** Station is currently its own label; could become `Location{type:'station-airfield'}` etc.
2. **`Person.names[]` as sub-document vs own node** — affects cross-entity name search. Decided for Station: own `Name` node (`HAS_NAME`). Person, Unit, Organization and the rest still carry `names[]` until they get an editor.
3. **Full node versioning** — partially answered for PT blocks by the `previous*` one-step revert + the R2 `history/` append-only log (see `PROPOSALS.md`). A broader `EditEvent` stream covering scalars and edges remains deferred until mis-edit recovery on those becomes a real need.
4. **Migrate Unit `(:Description)-[:ABOUT]->` stack to `(:Unit)-[:HAS_CONTENT]->`.** Drop the legacy ABOUT shape once done.
5. **Migrate Station / Transport `description` (free text) + `links` (JSON) to `HAS_CONTENT` + `REFERENCED_IN`.**
6. **`Event` → `Incident` consolidation.** Both labels coexist; the legacy `Event` import is read-only.
7. **Outline ingestion for documentary outlines.** Lift `description` to `HAS_CONTENT`, `gallery` to `HAS_IMAGE`, `links` to `REFERENCED_IN`, `people` to `MENTIONS`. The `Outline` node currently carries the legacy properties verbatim.
8. **`Transport.type` (free text) → `OF_CLASS` (`VesselClass` node).** *Not planned any more: #458 added `Transport.kind` (aircraft or vessel), guessed once from `type`, and left `type` as it is.* Build the one-shot mapping table from observed `type` strings (`Bomber`, `MTB`, `Fishing boat`, …) to canonical class slugs from the seed taxonomy, run it once, then drop the property. Editor must reject unmapped vessel classes — Jan adds new ones via admin instead of free-texting.
9. ~~**The state of an entity made in the editor (`/<kind>/new`).**~~ Decided (#513): every kind with a `/<kind>/new` (Person, Unit, Organization, Station, Transport, Location, EquipmentType, Outline, Operation, Incident) is created as `draft`, so an editor can write the whole entry and press *Publiser* when it is ready. See *Publication state*.
