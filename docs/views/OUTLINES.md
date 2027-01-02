# OUTLINES

`/outlines/:slug?` — Outlines list and outline detail panel.

## Status

`partial` — the detail page and its editors are written up here; the list (`OutlinesView`) is not.

---

## Detail page (`OutlineDetail.vue`)

Public reading: the description (`HAS_CONTENT`), the gallery, the links (`REFERENCED_IN`) and **Omtalte personer**, the
people the outline mentions (`(:Outline)-[:MENTIONS]->(:Person)`).

An admin has the tabs *Forhåndsvisning / Rediger / Forslag*. **Rediger** holds:

The editors save to the outline's working copy (#628): nothing is in the graph, or seen by a visitor or the analysis,
until «Publiser». The photos are the exception, as for every kind.

| Editor | Writes | Endpoint |
| --- | --- | --- |
| Bot («Be om forslag») | a request for a proposal bundle | `/api/proposals/*` |
| `PageSlugEditor` | the address | `POST /api/admin/outline/:slug/rename-preview`, `…/rename` (the endpoints of every kind, `api/admin/[kind]/[slug]`) |
| `DescriptionEditor` | the description sections | `PATCH /api/admin/outline/:slug/sections` |
| `OutlinePeopleEditor` | the mentioned people | `PATCH /api/admin/outline/:slug/people` |

### Create (#433)

An admin makes an outline from **«+ Ny… → Informasjon»** on `/registre`, which opens `/outlines/new`
(`AdminOutlineNewView`): a title, and a slug made from it that can be edited. «Opprett» posts to
`POST /api/admin/outline/new` (admin only; it makes a stub and a working copy, so the name is in the graph from the first publish; 409 for a slug that is taken or an old name of another
page) and opens `/outlines/<slug>?created=1`, which starts in **Rediger**: the new outline has no text
yet, so the preview would be empty. The text, the photos and the people are written there, with the
editors above. The node has no `sanityId`, so the Sanity sync leaves it alone (`SANITY-SYNC.md`,
*Outlines*).

### Rename (#456)

`PageSlugEditor` has its own button: «Endre adressen» asks `rename-preview` what would change, and confirming it
posts `rename`, which saves the new address to the working copy. The rename itself happens on publish, and is `renameSlug` (`SCHEMA.md`, *SlugAlias*): the old address leads on, links in
descriptions are rewritten, and what the outline produced follows (`originOutline`).

Both endpoints answer 409 while a bot job is pending for the outline, or a bundle made from it or changing it has
something left to decide (`functions/_lib/rename-block.ts`): those name the outline by slug. An archived bundle made
before a rename still names the old slug; accepting it after a restore would not mark the outline as absorbed.

The outline sync matches on `sanityId` and never changes a slug, so a rename here stays.

### People (#389)

The people are a plain link: a person is in the list or not, with no role, dates, order or note. `OutlinePeopleEditor`
wraps `RelationListEditor` with `OutlineMentionsStrategy`; the page loads the rows and the picker's targets (every
person) for admins only.

`PATCH …/people` takes `{ people: [slug, …] }` and saves the list to the working copy: on publish a person still
listed keeps their edge and whatever it carries, a new one gets `state: 'verified', sourceRef: 'admin-edit'`, the rest
go. A slug that is no person is a 400 naming it; an outline that does not exist is a 404.

`POST …/people` takes `{ add: [slug, …] }` and only links: nobody is removed, and someone already listed keeps their edge.
The admin search (`/admin/search`, #556) uses it to link the people a text search found to a chosen outline. It answers
`{ added }`, the number not linked before. The link waits in the outline's working copy until it is published.

Until cutover Sanity is the master of the list (#548, `docs/SANITY-SYNC.md`): on every run the outline sync adds the
people Sanity names and removes those with a `sanityId` that it does not name. So a change made here to a Sanity
outline is undone by the next run unless it is made in Sanity too. People without a `sanityId` and outlines that are not
in Sanity are left alone.
