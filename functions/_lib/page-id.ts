/**
 * A page's permanent id (#545): a random `id`, given when the node is created and never changed, unlike its slug. Every
 * create sets it (`SET n.id = randomUUID()`), and `scripts/migrations/backfill-page-ids.ts` gave the older pages one.
 * Pure, so the sync scripts can import it.
 */

/** The labels that have a page of their own and can be renamed (`KIND_LABELS` in duplicate.ts). A Source has its own `id`. */
export const PAGE_LABELS: readonly string[] = [
  'Person', 'Unit', 'Organization', 'Station', 'Transport', 'Operation', 'Incident', 'Location', 'EquipmentType', 'Outline',
]
