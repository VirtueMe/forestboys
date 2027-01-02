# Milorg Utforsker — Documentation Index

Entry point for all design and architecture documents.

---

## Top-level

| Document | Description |
|---|---|
| [STRATEGY.md](STRATEGY.md) | Why we're rebuilding and the decisions that shape every implementation choice |
| [ASSESSMENT.md](ASSESSMENT.md) | Factual record of the original milorg-2 codebase |
| [STACK.md](STACK.md) | Tech stack, CSS custom properties, Tailwind migration plan |
| [DATA.md](DATA.md) | Sanity schema, GROQ queries, IndexedDB caching strategy |
| [COLOURS.md](COLOURS.md) | Org and district colour maps, derivation and fallback |
| [DB.md](DB.md) | Long-term graph database consideration — note for the motstandsbevegelsen handoff |
| [EQUIPMENT-LIFECYCLE.md](EQUIPMENT-LIFECYCLE.md) | Equipment lifecycle possibilities — manufactured, in service, lost / never recovered (discussion, nothing decided) |
| [PERSON-STATIONED-AT.md](PERSON-STATIONED-AT.md) | Linking a Person to a Location / Station with role and timeframe (implemented; migration waits on SANITY-SYNC) |
| [SANITY-SYNC.md](SANITY-SYNC.md) | Keeping the graph in step with Sanity until cutover — Sanity is master, field-by-field sync, curated mappings for reshaped data |
| [CLOUDFLARE.md](CLOUDFLARE.md) | What the production site is made of: bindings, variables and secrets by name, the rules that have cost time, and how the bundle-events worker is deployed (#181) |
| [BUNDLE-FORMAT.md](BUNDLE-FORMAT.md) | Packages of entity snapshots and how an import becomes a review bundle — no Sanity metadata, a source ref per entity (#159) |
| [ROLES.md](ROLES.md) | Requirements for editable relation roles with name, description and a visitor-facing explanation popover (draft) |
| [PERSON-RANKS.md](PERSON-RANKS.md) | Requirements for a person's known rank plus an optional dated rank history with acting flag and sourced notes (draft) |
| [NAMED-QUERIES.md](NAMED-QUERIES.md) | Named queries: the server owns the browser's reads, so a draft can be hidden from visitors; how to add one (#371, #377) |
| [TRASH.md](TRASH.md) | Delete an entity into a trash in R2, restore it as a draft, or delete it for good; the snapshot, the tombstone and what a restore reports (#519) |
| [HISTORY.md](HISTORY.md) | A version of a page per publish in R2: what is kept, when it is written, compare and restore (#520) |
| [ACTIVITY.md](ACTIVITY.md) | The activity report: created, edited and deleted per type and Norwegian day, from the `Change` log; the day boundary, what is counted, deleted and renamed pages, the endpoint and its limits (#199) |
| [SELF-EVOLVING-ARCHIVE.md](SELF-EVOLVING-ARCHIVE.md) | Vision and decisions: an analysis loop where AI proposes knowledge and system changes, editors decide, every run is recorded; started by hand by an admin, with a monthly run limit (epic #337, #351) |

---

## Views

| Document | Route | Description |
|---|---|---|
| [views/EVENTS.md](views/EVENTS.md) | `/events`, `/events/:slug` | Hendelsekatalog — filters, timeline, event list, and event detail. Replaces both `/events` and `/directory` from the original. |
| [views/LOCATIONS.md](views/LOCATIONS.md) | `/locations/:slug?` | Map explorer with location detail |
| [views/PEOPLE.md](views/PEOPLE.md) | `/people/:slug?` | People list and person detail |
| [views/STATIONS.md](views/STATIONS.md) | `/stations/:slug?` | Stations list and station detail |
| [views/TRANSPORT.md](views/TRANSPORT.md) | `/transport/:slug?` | Transport list and detail |
| [views/OUTLINES.md](views/OUTLINES.md) | `/outlines/:slug?` | Outlines list and detail |
| [views/HOME.md](views/HOME.md) | `/` | Landing page |
| [views/ABOUT.md](views/ABOUT.md) | `/about-us` | About page |

---

## Components

| Document | Component | Description |
|---|---|---|
| [components/CUSTOM-SELECT.md](components/CUSTOM-SELECT.md) | `CustomSelect.vue` | Org/district filter dropdown (single and multi-select) |
| [components/EVENT-PANEL.md](components/EVENT-PANEL.md) | `EventPanel.vue` | Event detail renderer (title, description, gallery, links) |
| [components/TIMELINE-INFO.md](components/TIMELINE-INFO.md) | `TimelineInfo.vue` | Knight Lab Timeline3 wrapper |
| [components/MAP-INFO.md](components/MAP-INFO.md) | `MapInfo.vue` | MapLibre map with clustering and detail panel |
| [components/EVENT-INFO.md](components/EVENT-INFO.md) | `EventInfo.vue` | Original event detail component — reference only |
