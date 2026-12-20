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
- **A tombstone** is written (`docs/SCHEMA.md`, *Tombstone*): the slug stays claimed, and the syncs skip its Sanity id.

## The snapshot

One object, `deleted/<kind>/<slug>/<at>.json`, in the `PROPOSALS` bucket (`src/utils/trash.ts`): every node of the deleted set with
all its properties, and every relationship that touched one of them. An end that is not part of the deleted set (a unit, a source,
an event) is named by its `slug`, `id` or `key`; a node with no key of its own (a `Name`, a `SlugAlias`) is tagged while a restore
works. A relationship to a node with no key at all stops the delete: it could not be put back.

The listing reads the object's custom metadata (kind, name, who, when, counts), never a body.

**Photos are not copied.** A photo is a `Source` and its files live under `i/<id>/` in `IMAGES`, possibly shared. A delete removes
the `HAS_IMAGE` edge; the snapshot keeps the edge (caption, order, hero) and the Source id, and a restore makes the edge again. The
`Source` and its files stay, as when an editor removes a photo from a page.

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

## Not covered

- A delete does not rewrite links to the entity in other pages' descriptions; they go dead like any link to a page that is gone, and
  the link checker (#95) reports them. A restore needs no rewrite for the same reason.
- When saves become working copies in R2 (#521), an entity that was never published is a stub plus a working copy; deleting it
  removes both and needs no trash entry.
