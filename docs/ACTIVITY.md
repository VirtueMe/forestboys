# The activity report (#199)

**Admin › Datakvalitet › Aktivitet** (`/admin/quality/activity`) says how much is happening in the archive: how many pages were
created, edited and deleted, by type, per Norwegian day. Admins only.

It reads the `:Change` log (`docs/SCHEMA.md`, *Change*), which every entity write leaves through the facade (#198). So it counts
what is done **in this app**, by editors and by accepted bundles. The Sanity sync writes outside the facade and is not in it, and
neither are the kinds the log leaves out (sources, pages and cards, roles, ranks, site settings, users). Nothing is reconstructed for
the time before the log began: the report is empty for those days.

## The page

- **Yesterday is the default**, by Norwegian calendar day. A table with one row per type and the columns *Opprettet*, *Endret* and
  *Slettet*, and a *Sum* row.
- **Every number opens what is behind it.** A type name or a number opens the week per day (from a single day: the seven days ending on it);
  a day's number opens that day per type. *I går* and *Siste 7 dager* jump between the two; *Tidligere* and *Senere* step by the
  length of the period. *Senere* stops where the period ends yesterday, and a period that would end later is moved back to end there: today is not over.
- **The list under the numbers** is the pages behind them, newest first: the title with a link to the page, the action, who, through
  which channel (*Redigering* is an editor, *Forslag* an accepted bundle), when, and the names the change touched.
- **Filters** for type, action, who and channel. The choices are those of the whole period, whatever is filtered now, so a filter never
  hides its own alternatives.
- **The address holds all of it**: `from`, `days`, `by` (`kind` or `day`), `kind`, `action`, `actor`, `via`. A link shows what the
  sender saw. No `from` means yesterday and no `days` means one.

## What is counted

A cell is the number of `:Change` records. Under it, when it is smaller, is the number of pages they were on: an entity edited five
times in a day is *5* with *1 side* under it. The *Sum* row counts a page once per column. Per type that is the sum of the rows above it; per day it is not, since a page
edited on two days is on both rows and once in the sum.

An edit that changed nothing writes no `Change` (the facade's rule), and a bundle entry logs once, however many ops it holds.

## The day

A day is a **Norwegian** day (`Europe/Oslo`), not a UTC one. `at` on a `Change` is UTC, so a day is the half-open range from the first
instant of that day to the first instant of the next, and the two days of the change of clocks are 23 and 25 hours long
(`functions/_lib/activity.ts`, tested around 29 March and 25 October 2026 and against the real graph in
`activity-query.neo4j.test.ts`). Because `at` is always `toISOString()`, the bounds compare as plain strings in Cypher.

## Deleted, renamed and gone

A `Change` keeps no title and no values, so the list asks for them:

- **An entity that still exists** is named from the graph and links to its page.
- **A deleted entity** has no page. Its title is the last one the trash (`docs/TRASH.md`) holds for it, and the row shows its id
  (`Person:slug`) next to it. When the trash has none, for instance after it was deleted for good, the id is the whole row.
- **Where a page is shown** is the browser's: a row carries a kind and a slug, and `gone`, and the page computes the address from the
  kind (`KIND_ROUTES`, and `/district/` for the units). A row that is `gone` has no link.
- **A renamed entity** is logged under the slug it had at the time (`docs/SCHEMA.md`), so its older rows read *finnes ikke lenger på
  denne adressen* and have no link. Following `SlugAlias` to the new page would fix that; it is not done.

## The endpoint

`GET /api/admin/activity?from=YYYY-MM-DD&days=1..31&kind=&action=&actor=&via=` (`functions/api/admin/activity.ts`), admins only. A
request it cannot read is refused with 400 before it touches the graph, and so is one whose last day is not over (a period ends
yesterday at the latest).

It answers with the summary (`byKind`, `byDay`, `total`, each with *changes* and *entities* per action), the filter choices
(`facets`), the entities with title, kind, slug and `gone`, `latest` (the last day the report can show) and `limits`.

The range and the filters are one query on `Change.at` (indexed), so a filter narrows what is read. The filter choices are a second
query over the whole range, which is why they do not depend on a filter, nor on the cut below. Then one lookup of the entities in the
list. The limits are said, never silent: at most **5000** changes are read (`truncated`: the counts are for the newest 5000 that
match) and at most **500** entities are listed (`listTruncated`). A shorter period or a filter gets under them; the test seeds a day
with one change too many and shows a filter reading the one the cut leaves out.

## Not done

- **A daily summary** sent or posted somewhere. The page is the only delivery.
- **Switching it on at the cutover.** The page is behind the admin role only; it shows what the log has, which is nothing until the
  facade has been in use.
- **The sync.** The report is for the time after Sanity is retired (#90).
