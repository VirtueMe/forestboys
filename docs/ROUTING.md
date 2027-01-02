# Routing architecture

## Routes

```
/                          Home — welcome/orientation, Sanity `home` doc
/map                       Map explorer — clusters, filter panel, geolocation
/map/:slug/:child?         Map + location detail in sidebar; child = sub-entity slug
/events                    Hendelsekatalog — list + timeline, URL-synced filters
/events/:slug              Hendelsekatalog — detail mode, scoped timeline
/stations                  Stasjoner list
/station/:slug             Stasjon detail
/location/:slug            Sted detail (admin: Rediger + /location/new)
/equipment/:slug           Utstyr detail (admin: Rediger + /equipment/new)
/people                    Personer list — virtual scroll, search
/person/:slug/:child?      Person detail; child = sub-entity slug
/transport                 Fremdriftsmidler list
/transport/:slug/:child?   Fremdriftsmiddel detail
/outlines                  Oversikter list
/outlines/new              Create an outline: title + slug (admins), then the page opens in edit mode (#433)
/outlines/:slug            Oversikt detail
/source/:slug              One source (#179); the slug is the Source's id. Photographs have no page
/registre                  Registre (stub)
/about                     Om oss
/endringslogg              Endringslogg — releases from CHANGELOG.md + commits since the latest tag

— Legacy redirects —
/event/:slug/:child?  →  /events/:slug
/directory            →  /events
```

## Vue Router config

```typescript
{ path: '/',                        component: HomeView },
{ path: '/map',                     component: MapView },
{ path: '/map/:slug/:child?',       component: MapView },
{ path: '/events',                  component: EventsView },
{ path: '/events/:slug',            component: EventsView },
{ path: '/event/:slug/:child?',     redirect: to => ({ path: `/events/${to.params.slug}` }) },
{ path: '/directory',               redirect: '/events' },
{ path: '/stations',                component: StationsView },
{ path: '/station/:slug',           component: StationDetail },
{ path: '/location/:slug',          component: LocationDetail },
{ path: '/equipment/:slug',         component: EquipmentDetail },
{ path: '/people',                  component: PeopleView },
{ path: '/person/:slug/:child?',    component: PersonDetail },
{ path: '/transport',               component: TransportView },
{ path: '/transport/:slug/:child?', component: TransportDetail },
{ path: '/outlines',                component: OutlinesView },
{ path: '/outlines/new',            component: AdminOutlineNewView },
{ path: '/outlines/:slug',          component: OutlineDetail },
{ path: '/registre',                component: RegistreView },
{ path: '/about',                   component: AboutView },
{ path: '/endringslogg',            component: ChangelogView },
```

---

## Top navigation

5 items — desktop top bar, mobile hamburger dropdown.

```text
Hjem  Hendelsekatalog  Kart  Registre  Om oss
```

Active route: underlined (desktop), navy highlight (mobile dropdown).
Mobile: hamburger toggles full-width dropdown panel; closes on navigation or outside tap.

---

## Registre — archive hub

`/registre` is a landing page linking to the four archive sections.
Each section keeps its own top-level path so that cross-links from the map,
events, and other views resolve correctly without indirection.

| Section | Path |
| --- | --- |
| Personer | `/people`, `/person/:slug/:child?` |
| Fremdriftsmidler | `/transport`, `/transport/:slug/:child?` |
| Stasjoner | `/stations`, `/station/:slug` |
| Annen informasjon | `/outlines`, `/outlines/:slug` |

---

## /events — unified EventsView

`/events` and `/events/:slug` both render `EventsView`. No separate EventDetail component.

**List mode (`/events`):**

- Timeline3 full-width, virtual scroll list below
- Filters (org SELECT, district CustomSelect, text search) synced to URL query params
- Selecting an event in the timeline sets `#slug` hash → event panel slides in without route change

**Detail mode (`/events/:slug`):**

- Timeline scoped to the slug event's org + district
- Filters shown as read-only context labels — changes do NOT sync to URL
- Back → bare `/events`

Hash navigation: `#event-slug` appended to either mode URL for in-page event panel without full navigation.

---

## Tabs on entity pages — `#edit`, `#history`

For a signed-in admin, `#edit` and `#history` open that tab, and clicking a tab updates the hash
(`AdminViewTabs`, `utils/tabHash.ts`). `#proposal=<bundleId>` opens that bundle on the «Forslag» tab.
On `/events` a hash that names an event is never overwritten by a tab click.

---

## /map — MapView with sidebar detail

`/map/:slug` opens the sidebar (AppDrawer → DetailView) for the location matching `:slug`.
`:child` is reserved for sub-entity context within the location detail.

Map behaviour per route:

| Route | Map behaviour |
| --- | --- |
| `/map` | Restore `mapState` from IndexedDB, or fitBounds on full dataset |
| `/map/:slug` | `map.flyTo(location.coordinates)` at zoom 14 |
| `/map/:slug/:child` | No additional map change |
| `/person/:slug` | No map change — person has no coordinates |

---

## Data relationships

```text
Location → Events    (location.events[])
Location → People    (location.people[] — convenience denormalization)

Event → People       (event.people[])
Event → Location     (event.location reference)

Person → Events      (person.events[] — primary relationship)
Person → Locations   (derived: person.events[].location — sparse, many empty)
Person → Stations    (person.stations[] — sparse)
```

Person connects to the graph **primarily through events**, not locations directly.
Correct traversal: `Location → Events → People`, not `Location → People`.

---

## Shareable URLs

Every entity is directly linkable. Opening a direct URL loads the entity from IndexedDB by slug.

```text
/map/oslo
/events/gulltransporten-1940
/person/leif-andreas-larsen-s-lt-nniu
/map/oslo/leif-andreas-larsen
/person/leif-andreas-larsen/gulltransporten-1940
```

---

## SPA routing and HTTP status codes

The app uses `createWebHistory`. There is no `404.html`: Cloudflare Pages answers every path that is not a file with
`index.html`. `functions/_middleware.ts` sets the status for entity routes (`/person/:slug`, `/district/:slug`,
`/organization/:slug`, `/outlines/:slug`, `/station/:slug`, `/location/:slug`, `/equipment/:slug`, `/transport/:slug`,
`/events/:slug`, `/map/:slug`): 200 when the slug is in the list of pages that exist, 404 when it is not (the app still
renders `NotFoundView`), and 200 when there is no list. The same list is `/sitemap.txt`. See `functions/_lib/sitemap.ts`.

A **draft** is not in the list (#374), so its address answers 404 to everyone, a visitor and an editor alike, and `/sitemap.txt` and the
redirects leave it out: an old address that leads to a draft is not listed either. An editor still sees the page, because the app
renders it from the same `index.html` and asks the server for drafts. Publishing and unpublishing rebuild the list
(`PUT /api/admin/<kind>/<slug>/state`), and so does the daily age limit; a draft made in the editor or accepted from a bundle
is not in it until it is published.

An unknown slug that is the old address of a renamed page (a `SlugAlias`, docs/SCHEMA.md; #96) is a **302** to the page,
not a 404: `/person/old/medlemmer` → `/person/new/medlemmer`, keeping the prefix the reader used (`/location/` stays
`/location/`), the rest of the path and the query. The middleware reads the old addresses from the same KV list (a line
with a tab, `old<TAB>new`), so it asks the graph nothing; `/sitemap.txt` does not list them. In the app the same happens
for a reader who never reaches the server: `DetailPage` looks the slug up when a page finds nothing
(`src/utils/aliasRedirect.ts`), and `/events/:slug` goes through `resolveSlug`, which knows aliases too.

The `?p=` restore in `index.html` stays for a while so links redirected by the old `404.html` still resolve. The
service worker handles navigation requests for returning visitors.
