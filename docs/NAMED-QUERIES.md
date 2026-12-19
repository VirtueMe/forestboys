# Named queries — the server owns the browser's reads

Named queries (#371), built first for Source and Article in #377 (registry skeleton and one pattern view). Part of the
draft/published epic #376. **Built for `source.*`, `article.*`, `person.*`, `unit.*`, `organization.*`, `event.*`, `transport.*`, `equipment.*`, `location.*`, `station.*`, `outline.*`, `registre.*`, `sitecache.*`, `eventlist.*`, `eventday.*`, `page.*`, `role.*`, `entityname.*`, `relation.*`, `picker.*`, `slug.*` and `admin.*`: every read of the browser is a named query, and the free-form endpoint was removed in #382.** The last section is the how-to.


Publish and unpublish (#373): `admin.entityState` and `admin.entityLinkedFrom` (editor only, one branch per kind) feed the badge and the confirmation in the edit header; the write is `PUT /api/admin/<kind>/<slug>/state`.

Duplicate (#375) is a write, not a read: `POST /api/admin/<kind>/<slug>/duplicate` (`functions/_lib/duplicate.ts`) makes a `draft` of the same kind with the original's scalar properties and `HAS_CONTENT` sections. It does not copy relations, images or source links (`CITES`, `SOURCED_FROM`), nor `slug`, `sanityId`, the Sanity bookkeeping (`*_sha`, `*_graphSha`, `sanityUpdatedAt`) or the claim provenance (`*_sourceRef`, `*_state`), which describe the original's history in the archive. The copy's name (`canonicalName`, or `codeName` for an event) gets « (kopi)» and its slug is made from that name, the first free of `x`, `x-2`, …; a slug in the body is used as given or refused with 409. Admins only, like the create endpoints. The edit header's *Dupliser* button calls it and opens the copy in edit mode.

---

## Why

`POST /api/neo4j/query` is public and runs whatever Cypher the browser sends. A read transaction stops writes, but
it hides nothing: anyone can post their own query, so no filter in the app can keep a draft (#372) away from a
visitor. The server has to own the Cypher and decide from the session what a request may see.

The browser's Cypher was 40 files and about 154 call sites, all through a free-form `neo4jQuery()` in
`src/composables/useNeo4j.ts` (inventory in the comment on #371). None of it wrote. All of it has moved to
`functions/_queries/`, and `neo4jQuery` and the endpoint are gone (#382).

---

## The pieces

```
browser                          Pages Function                         Neo4j
readQuery('source.byId',   →   POST /api/neo4j/read                 →  Query API, Read
           { id })               { name, params }
                                 1 look the name up in the registry
                                 2 resolve the user (cookie → D1 role)
                                 3 access: 'editor' needs admin/editor
                                 4 validate params against the schema
                                 5 add $drafts (true for editors only)
                                 6 run the registry's Cypher
                        ←        { rows }
```

The old endpoint stayed until every site had moved, so the migration could go one area at a time. #382 removed it:
`/api/neo4j/query` now answers `410 Gone` to every method (`functions/api/neo4j/query.ts`, `query.test.ts`), so a page from
a cached older bundle gets a clear error and nobody can post their own Cypher.

### The endpoint

`POST /api/neo4j/read`, body `{ name: string, params?: object }`, answer `{ rows }`, the same shape as today. Errors:
unknown name 404, access 401/403, bad parameter 400 naming the parameter, too many rows 413, timeout 504.
Per-request limits stay as now (20 s, 50 000 rows); a query may lower them.

The old `{ query }` body is **not** accepted here, so the new endpoint can never become a second free-form one.

### The registry

```
functions/_queries/            (not under api/: nothing here is a route)
  registry.ts                  collects the areas, checks names are unique
  define.ts                    defineQueries(), the schema types, the helpers below
  source.ts                    source.byId, source.sections, source.referrers
  article.ts                   article.bySlug, article.sections
```

One module per area, named after the area of the site (the split in #371: person/unit/organization, event/transport/
equipment, …). Each module's queries are listed in `AREAS` in `registry.ts`, which refuses a name defined twice. A query
is a name and a definition:

```ts
export const sourceQueries = defineQueries('source', {
  byId: {
    access: 'public',                       // or 'editor'
    params: { id: 'string' },               // the schema, see below
    cypher: `
      MATCH (s:Source {id: $id}) WHERE ${visible('s')}
      RETURN s.id AS id, s.title AS title, …`,
  },
})
```

Names are `<area>.<what>`, lower camel case after the dot: `source.byId`, `article.sections`.

**Parameter schema.** A small hand-written schema, no new dependency (the repository has no validation library, and the
shapes needed are few):

| Type | Meaning |
|---|---|
| `'string'` | non-empty, at most 500 characters |
| `'string?'` | optional, or `null` |
| `'int'` / `'int?'` | integer, within ±2^31 |
| `'bool'` / `'bool?'` | boolean |
| `{ list: 'string', max: 200 }` | list of that type, at most `max` items |
| `{ enum: ['a', 'b'] }` | one of these |

Anything not in the schema is **refused**, not ignored, and so is a name the server reserves (`drafts`). The
validated object is what reaches Neo4j. A query that needs an edge name, a label or a `WHERE` fragment from the
caller does not exist: where the client used to choose one (the relation strategies, #383), the registry holds one
fixed query per choice, built by a server-side factory from a whitelist (below).

**Factories.** Several queries differ only in a label or an edge: «the sections of this Source», «of this Article»,
«of this Person». A factory in `define.ts` builds each as its own named query from a whitelisted label and key, so the
text is written once and the label never comes from the client:

```ts
sections: sectionsOf('Source', 'id'),     // → MATCH (:Source {id: $id})-[:HAS_CONTENT]->(d:Description) …
```

### Access

`access: 'public'` runs for everyone. `access: 'editor'` requires a signed-in user with role `admin` or `editor`
(the same rule as `requireEditor`) and answers 401 or 403 otherwise. A third of today's sites are editor-only (slug
checks, relation pickers, relation loads), so they never become part of the public surface.

### The draft rule

For **every** request the server works out one boolean from the session, `drafts`: true for `admin` and `editor`,
false for visitors, and false for `pending` and `denied`. It is added to the parameters by the server; the schema
cannot declare it and a request that sends one is refused, so nothing the browser sends can switch it on.

A query uses it through one helper, so the rule is written once:

```ts
visible('s')   // →  ($drafts OR coalesce(s.state, 'published') = 'published')
```

`coalesce` is deliberate: until #372 puts `state` on every entity, a missing `state` means published, so the rule can
land first and change nothing for anyone. When #372 has backfilled, the fallback stays as the safe default.

The rule is applied to **every node a public query returns or counts**, not only the one the page is about. A page
about a published Source lists the entities that cite it (`source.referrers`): a draft among them must not show to a
visitor, so that query filters the referrer too. What a published page shows for a relation to a draft entity is an
open decision in #372 (suggestion there: not shown to visitors); this design builds the mechanism and applies the
suggestion, so it is a one-line change per query if the decision is the other way.

A test keeps the rule from being forgotten (below).

### Users and cost

The user is resolved with `resolveUser` (cookie or bearer, role read from D1). A visitor has no cookie, so there is no D1
read for them. A signed-in editor costs one D1 read per query, about ten for a page. That is acceptable; if it ever
shows, the role can be cached in the isolate for a few seconds, which is a change inside the endpoint only.

The endpoint answers `Cache-Control: private, no-store`: the same name and parameters give different rows to an
editor and a visitor, and a POST is not cached in any case, so this documents the intent and guards a later change.

### The client

`src/composables/useNeo4j.ts` holds one function, the only way the browser reads the graph:

```ts
export async function readQuery<T = Record<string, unknown>>(name: string, params: Record<string, unknown> = {}): Promise<T[]>
```

Same `{ rows }` back, same error handling, so a composable changes one call and keeps its row types:

```ts
// the old way, free-form (removed in #382)
neo4jQuery<SourceNode>(`MATCH (s:Source {id: $id}) RETURN …`, { id })
// now
readQuery<SourceNode>('source.byId', { id })
```

The Cypher moved out of `src/` into `functions/_queries/`.

---

## The e2e record and replay

Recorded pages are found again by the **name** of the query and its parameters (`scripts/e2e/replay-key.ts`):

- `namedRequestKey(name, params)` is `@read:<name>\0<stable params>`, with the keys of the parameters sorted.
- A recording holds `{ name, params, rows }` per query. `record-fixtures.ts` listens for `POST /api/neo4j/read` and
  `e2e/helpers/replay.ts` answers it; a request to any other `/api/` path is a miss and fails the test.
- Registry-wide queries without parameters are cut to the first rows (`capNamedRows`).

**No recorded page uses Source or Article** (nine fixtures: equipment, event, events list, location, organization,
person, station, transport, unit). So #377 re-records no fixture, and the new replay path is covered by a unit test of
the key and the recorder, not by a real page. The first fixtures to move are in #378 and #379, which is where the
re-record the issue asks for lands. I would rather say that than re-record pages that did not change.

`src/composables/cacheFreshness.ts`: an admin write invalidates the cache, a read does not. `isAdminWrite` is false for
the read endpoint, a case in `cacheFreshness.test.ts`.

---

## Tests

1. **Unit, no database.** Parameter validation (each type, refused extras, the reserved name); registry invariants:
   names unique and well formed, every query's declared parameters are the ones its Cypher uses (`$name`), no query
   text contains a write clause (`CREATE`, `MERGE`, `SET`, `DELETE`, `REMOVE`, `CALL` of a procedure (a `CALL { … }` subquery is allowed), `LOAD`, `FOREACH`, `DROP`; Neo4j refuses it in a
   read transaction anyway, this catches it before); **every `public` query's Cypher contains `$drafts`, or declares
   `draftRule: { none: '<reason>' }`.** That last test is the one that keeps a later query from leaking.
2. **Against the local Neo4j** (`npm run test:neo4j`, `zz-test-` nodes): a visitor and an editor ask the same name; with a
   node whose `state` is `'draft'` the visitor gets no row and the editor gets it; a node without `state` is shown to
   both; a referrer that is a draft is hidden from a visitor; a request with `drafts` in the body is refused.
3. **The endpoint, with a fake environment:** unknown name, 401 and 403 for an editor query, 400 for a bad parameter.
4. **Replay key and recorder** as above.

---

## What is built, and what is left

Built in #377: `functions/api/neo4j/read.ts`, `functions/_queries/` (`define.ts`, `registry.ts`, `source.ts`,
`article.ts`), `readQuery()`, `useSourceData` and `useArticleData` moved over, the replay and recorder change, and the
tests above (`functions/_queries/*.test.ts`, `queries.neo4j.test.ts` in `npm run test:neo4j`, `read.test.ts`).

Built in #378: `person.ts`, `unit.ts`, `organization.ts` (the 22 public page reads of `usePersonData`, `useUnitData`,
`useOrganizationData`), the fixtures of the person, unit and organization pages re-recorded by name (the same row
counts as before), and `entity-pages.neo4j.test.ts`. The relation lists on those pages (`fetchEntries` /
`fetchTargets` of the strategies) are still free-form until #383. A gallery or list hides a draft node on any hop
(the page's entity, the related entity and the Source), and `CALL { … }` subqueries are allowed in a query.

Built in #379: `event.ts`, `transport.ts`, `equipment.ts` (the 17 public page reads of `useEventData`, `useTransportData`,
`useEquipmentData`). An event has one query per kind (`event.operationSections`, `event.incidentSections`, …), built by
`perKind()` so the label is fixed on the server and the composable picks it by name. `citedSectionsOf()` in `define.ts`
is the sections-with-citations text for Transport and Equipment. The crews of a transport's events
(`transport.eventCrew`) moved out of `src/utils/transportEventCrew.ts`; `event-crew.neo4j.test.ts` runs the registry's
query. The event, transport and equipment fixtures are re-recorded by name; the equipment page is now `rebecca`, because
`berit` is no longer in the graph (production included). The relation lists on those pages
(people, sub-events, places, crew, paired-with) are still free-form until #383, and `useEventsList` keeps its own copy
of the event-links query until #381.

Built in #380: `location.ts`, `station.ts`, `outline.ts` (the 16 public page reads of `useLocationData`, `useStationData`,
`useOutlineData`) and `source.byIds` for `useSourceRefs`, the first query with a list parameter (`{ list: 'string', max: 500 }`);
a draft Source does not resolve for a visitor. Location and Station use `citedSectionsOf`, Outline `sectionsOf` (it shows no
citations). A draft event is not listed on a place, and a draft person is not listed among an outline's mentions. The
Station's other names (`station.names`) check only the station: a `Name` is not an entity and has no state. The location and
station fixtures are re-recorded by name; there is no outline fixture (#158). The stay lists of the Location and Station
(`LocationStaysStrategy`, `StationStaysStrategy`) are still free-form until #383, and `useEventsList` keeps its own copy of
the event-links query until #381. `place-pages.neo4j.test.ts` runs the registry's queries against the local graph.

Built in #381: `registre.ts` (the eleven lists of /registre), `sitecache.ts` (the seven start-up lists `useLocationCache` keeps
in IndexedDB), `eventlist.ts` (/events), `eventday.ts` (the day panel), `page.ts` (the cards of Home and About, one query taking
the page's slug), `role.ts` (the Role vocabulary) and `entityname.ts` (names of the entities a proposal bundle points at;
editor only, one query per kind so the label never comes from the client). `event.ts` got `head`, `incidentAtLocation`,
`incidentAtStation` and `<kind>People`, which `fetchEventDetailFromNeo4j` (the event panel's preview) now uses, so its own
copies of the event-links and people Cypher are gone. A `Page`, `Card` or `Role` has no draft state; the Sources they
cite or show do, and carry `visible()`. `DatePanel` is fixed on the way (#98): it asked for `:Event`, `:LogEntry`, `title` and
`group`, none of which the graph has, so it now lists the Incidents and Operations of a date and badges each by kind.
`list-pages.neo4j.test.ts` runs the new queries against the local graph. The slug resolver in `useEventsContext` still
sends its own Cypher (#383, #384).

### The start-up cache is kept per audience

`useLocationCache` fetches the lists once and keeps them in IndexedDB. A named query gives an editor the drafts and a visitor
none, so one stored list would carry an editor's drafts to a visitor on the same device. Therefore:

- The key is `v21-audience:visitor` or `v21-audience:editor` (v21 added `state`, so a draft can be marked, #373) (`audienceFor(role)` in `cacheFreshness.ts`: `editor` for
  `editor` and `admin`, `visitor` for everyone else).
- `init()` waits for `/auth/me` before it reads or writes anything. A list is never stored under an audience the server did not
  fetch it for; if the role changes while the lists are on their way, they are dropped and fetched again.
- Leaving editor mode (sign-out, an expired session) deletes the stored editor list and swaps the lists on screen for the
  visitor's. Signing in loads the editor's.
- The old key `v19-station-names` held one list for everyone, written by whoever opened the app. An editor's device may hold
  drafts in it, so it is deleted on start, not read.

Built in #383: `relation.ts` (the 32 lists the detail pages show for an entity's links, and the editors start from: a person's
memberships, courses, incidents, operations, stays and rank history; the people, units and operations of a unit, a course
and an organization; the people, sub-events, organizations, units, six place slots, transport and crew of an event;
outline mentions, equipment pairs, crew of a transport, the people of a place) and `picker.ts` (the 13 lists an editor
chooses a target from). The edge, the note edge and the label of every list are written in the file, one query each; a
builder (`withNotes`) writes the note, its citations and its sourced-from Source once, and puts `visible()` on each Source.
`relation.*` is **public**, not editor: the detail pages read the same lists for a visitor, and a link to a draft entity is
left out for a visitor (decision 3 below). `picker.*` is **editor only**. `orderedMemberQueries.ts` and the Cypher of the
strategies are gone from `src/`; `member-order`, `event-transport-order` and `event-people-list` run the registry's queries.

### The pickers are not fetched for a visitor

Every detail page used to load the picker lists with its data, for everyone: a visitor opening a person page downloaded every
incident, operation, unit and person. `fetchTargets` of every strategy is now `pickerTargets('picker.<what>')`
(`src/components/relation/editorTargets.ts`): it waits for `/auth/me` and, for anyone but an editor or an admin, returns an
empty list without a request. An editor still gets the lists on every page load; someone who signs in without changing page has
empty pickers until they navigate. The recorder (`record-fixtures.ts`) sends a short admin token, signed with the local
`SESSION_SECRET`, with the named queries of its edit-mode pass: the server answers a picker for a signed-in editor only, and the
stand-in admin of the page exists in the browser alone.

Built in #384: `slug.ts` (the slug checks of the eight scalar editors, the event and outline slug fields and the new-outline form,
editor only, one query per kind so the label is fixed; `slug.event` and `slug.outline` also count another page's old address,
and `SlugField` takes the query's name in place of a route and a list of labels), `admin.ts` (`admin.ranks`, `rankBranches`,
`countryCodes`, `reviewItems`, `roleSections`) and `source.search` for `SourcePicker`. `AdminPagesView` reads `page.cards`, the
query Home already uses: an editor gets the drafts through `$drafts`, so it needs no query of its own. No fixture changed: a slug
check runs when someone types, which the recorded edit mode does not. `admin-editor.neo4j.test.ts` runs the new queries.

Built in #507: `slug.resolve` and `slug.aliasTarget`, the two public ones. `resolveSlug` (a bare slug in a description) and `aliasRedirect`
(an old address) call them; the kinds are fixed in the query (a test keeps them equal to `KIND_ROUTES`), and `visible()` applies to
the page and to the target of an alias, so neither a link nor an old address names a draft to a visitor. `admin.eventDistricts` and
`admin.eventParents` (editor only; an Operation and an Incident share one address space, so no label is sent) and `entityname.*`
(now with the code name first) serve the event proposal preview (`useProposalEventData`). `slug-public.neo4j.test.ts` and
`admin-editor.neo4j.test.ts` run them. The sitemap and the redirect in `_middleware.ts` leave a draft out (#374, `functions/_lib/sitemap.neo4j.test.ts`).

Built in #382: the free-form endpoint is removed, and the last free-form read moved first: `picker.personSearch`, the «@» person search of the text editor (editor only, `LIMIT 12`, drafts included for an editor). Nothing under `src/` calls `neo4jQuery` any more (it is deleted), the
replay key and the recorder know only named queries, and `/api/neo4j/query` answers `410 Gone`.

Left: the `state` property and its backfill (#372), the buttons (#373), the browser's caches (#374).

---

## Adding a query

1. **Pick the area's file** in `functions/_queries/` (or start `<area>.ts` and add its export to `AREAS` in
   `registry.ts`). The name is `<area>.<what>`, lower camel case after the dot.
2. **Write the definition** with `access`, `params` (every parameter the request may send, nothing else) and the Cypher.
   Use `$name` for values; a label, an edge name or a fragment of `WHERE` never comes from the caller. If the client used
   to choose one, write one query per choice (a factory like `sectionsOf` keeps the text in one place).
3. **Apply the draft rule** to every node the query returns or counts: `WHERE ${visible('x')}`. A public query that
   returns nothing an editor could hide says so, with the reason: `draftRule: { none: 'a fixed list of districts' }`.
4. **Use it**: `readQuery<Row>('area.what', { … })` in the composable. The Cypher leaves `src/`.
5. **Test it**: the registry test checks the form (parameters match the text, no write clause, `$drafts` or a stated
   reason). A query with a rule worth proving goes in `queries.neo4j.test.ts` with a `zz-test-` draft node and a
   visitor and an editor asking.
6. **Record the pages that use it** (`npm run e2e:record`): a named query is kept under its name and parameters.

---

## Decisions

1. **Endpoint name:** `POST /api/neo4j/read` (it began beside the old free-form one, which #382 removed). Alternative:
   `/api/q/<name>` with the name in the path, which logs and rate limits per query more easily. I prefer the first:
   one route, one place for the checks.
2. **Hand-written schema,** not a library: about 60 lines, nothing new to ship in the Worker. A library
   would give better messages and cost a dependency in `functions/`.
3. **Referrers of a Source hidden when they are drafts.** The mechanism needs the rule on every returned node; whether
   a published page should name a draft entity is #372's open question. The design applies «hide» and can flip it.
4. **`draftRule: { none: reason }`.** A public query that returns nothing an editor could hide (a list of the districts, say) may
   say so with a reason instead of carrying `visible()`. The alternative is no exemption and a `visible()` on
   everything; I would keep the exemption, since the test still forces the author to write the reason down.
5. **No fixture changes in #377**, as above: no page in `e2e/pages.ts` shows a Source or an Article.
