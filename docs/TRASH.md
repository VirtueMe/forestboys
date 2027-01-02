# The trash: delete, restore, delete for good (#519)

An admin deletes an entity from its edit header (*Slett*). The entity is not lost: it moves to a trash in R2, and
**Admin › Slettede sider** (`/admin/deleted`) restores it or deletes it for good.

## Delete

`GET /api/admin/<kind>/<slug>/delete` says what goes with the entity and what stops the delete; `POST` does it. Admins only.

- **Blockers.** A published entity has to be unpublished first (a visitor's link is never removed in one click). An open bundle that
  touches the entity (`pending` in its entity records, #273) has to be decided first.
- **Order.** R2 and the graph share no transaction, so: the snapshot is written to R2 and read back, and only then the graph is
  changed, in one transaction. If the snapshot cannot be written nothing is deleted; if the graph delete fails the snapshot is removed.
- **What is deleted** is what the bundle apply's `delete-entity` removes (`functions/_lib/entity-owned.ts`, #187): the node, its
  `Description` and `Name` nodes, the relation notes whose only subject it is, plus its `SlugAlias` nodes and the
  `CrewAssignment`s that touch it. The snapshot holds exactly that set.
- **Unpublished edits** (#611). A page with saved edits in its working copy takes them along: the snapshot holds the copy, the
  copy is removed with the page, and a restore writes it back. The dialog says so. While the page is deleted its copy is held as
  a publish holds it, also when there is none, so a delete is refused during a publish and no save goes through during a delete.
- **A never-published page** of a kind with working copies (person, unit, location, station, event, transport, equipment, organization, outline) is a stub plus a working copy
  (#542, #611). Deleting it removes both, and the links to it that wait in other copies, and writes no trash entry: it cannot
  be restored. One that has photos, or links other pages have written to it, goes to the trash like any other page.
- **A tombstone** is written (`docs/SCHEMA.md`, *Tombstone*): the slug stays claimed, and the syncs skip its Sanity id.

## The snapshot

One object, `deleted/<kind>/<slug>/<at>.json`, in the `PROPOSALS` bucket (`src/utils/trash.ts`): every node of the deleted set with
all its properties, and every relationship that touched one of them. An end that is not part of the deleted set (a unit, a source,
an event) is named by its `slug`, `id` or `key`; a node with no key of its own (a `Name`, a `SlugAlias`) is tagged while a restore
works. A relationship to a node with no key at all stops the delete: it could not be put back.

The listing reads the object's custom metadata (kind, name, who, when, counts), never a body.

**Photos are not copied.** A photo is a `Source` and its files live under `i/<hash>/` in `IMAGES`, possibly shared. A delete removes
the `HAS_IMAGE` edge; the snapshot keeps the edge (caption, order, hero) and the Source id, and a restore makes the edge again. The
`Source` and its files stay, as when an editor removes a photo from a page; only *Slett for godt* can delete them, when asked.

## Restore

`POST /api/admin/deleted/<kind>/<slug>/<at>/restore`. The entity comes back as a **draft**, with its text, names, old addresses,
crew and relationships. Refused (409) when the slug has a live page or is an old address of another page.

A relationship to something that is gone since is left out and reported in `skipped`. A crew assignment that no longer holds (its
event or transport is gone) is dropped by the same rule every writer uses (`DROP_STRAY_CREW`). The snapshot is removed last, so a
failure leaves it in the trash for another try.

## Delete for good

`DELETE /api/admin/deleted/<kind>/<slug>/<at>`. The snapshot is removed and the slug is free. A tombstone with a Sanity id stays,
marked `purged`, or the nightly sync would create the entity again; one without is deleted. Nothing expires on its own: the list
shows when each entity was deleted. An R2 lifecycle rule on `deleted/` can add an expiry later without code.

**The photos** stay by default: the `Source` nodes and files are left, as when an editor removes a photo from a page. The dialog has
a tick box *Slett bildene også* (off every time, and not shown for an entity with no photos), which sends `?images=1` (#524). Then:

- A photo is deleted only when nothing else uses it: its `Source` has no relationship left at all, so a photo that another page
  has, or that a description cites, stays. A `Source` whose url is not `/images/<hash>` (a hash that `isImageId` accepts) is left alone.
- The `Source` nodes go first, in the same transaction as the tombstone; the files after (`i/<hash>/400.webp`, `i/<hash>/900.webp`,
  `masters/<hash>.*` in `IMAGES`). A file that cannot be deleted is logged and leaves an orphan file, which is harmless; the other
  order could leave a photo with no file. Asking for the photos without an `IMAGES` binding is refused before anything is deleted.
- The answer says how many photos were deleted and how many were kept, and the page shows it.
- The copied-list (`_meta/copied.json`, #409) is not touched: it cannot remove an entry. A stale entry only says «already copied»
  for a Sanity image whose files are gone, which matters only to a page that still uses the image, and then it is kept by the rule above.

## Not covered

- A delete does not rewrite links to the entity in other pages' descriptions; they go dead like any link to a page that is gone, and
  the link checker (#95) reports them. A restore needs no rewrite for the same reason.
