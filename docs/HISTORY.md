# Page history (#520)

Every publish keeps a version of the page's content, which an editor can compare and restore on the page's **Historikk** tab.

## What is kept

A full snapshot per version: the page's own properties, its description sections with their sources, and a station's other
names. Relations, notes, images and sources are not in the snapshot; a link added or removed is a line in the version.

Stored in R2 in the `milorg-working` bucket, beside the working copies and apart from them:

    revisions/<kind>/<id>/<timestamp>.json

Keyed by the page's permanent `id`, so a rename moves nothing. The list is read from the objects' metadata alone. Every
version is kept. A failed write is logged and leaves a gap; it never fails the publish.

## When a version is written

- A publish from the editors, an accepted bundle, «Publiser» / «Avpubliser», and a restore.
- A published page with no history gets its content saved first, so the first change has a «before». It is dated as
  the content is: its newest Sanity stamp, or a later edit in the change log.
- A change that leaves the content, state and links as they were writes nothing.

Not written: the nightly Sanity sync, and photos (which go straight to the graph).

## Restore

Editors and admins. Only a published version, onto a published page. It is written to the graph at once, as a new
version; history is never rewritten. Unpublished edits are dropped, after the graph has the restore, and saves are
refused while it runs. The dialog names whose edits go.

## Endpoints

    GET  /api/admin/<kind>/<slug>/history         the versions, newest first
    GET  /api/admin/<kind>/<slug>/history/<at>    one version, the current content, and who has unpublished edits
    POST /api/admin/<kind>/<slug>/history/<at>    restore it

## Not covered

- Deleting a page for good (docs/TRASH.md) leaves its versions in the bucket.
- A duplicate's first version does not name the original (the change log does).
- A bundle's review page does not link to the history; a version does link to its bundle.
