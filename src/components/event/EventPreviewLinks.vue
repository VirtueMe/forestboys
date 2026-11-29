<template>
  <RelationListView
    v-for="list in lists"
    :key="list.slot"
    :entries="links[list.slot]"
    :strategy="list.strategy"
    :label="list.label"
    :kind-label="list.slot === 'other' ? e => e.linkType ?? null : undefined"
  />

  <!-- The crew already on the event: a bundle cannot change it, but it should not look gone. -->
  <section v-if="crewed.length" class="section">
    <h2 class="section-heading">Mannskap</h2>
    <div v-for="t in crewed" :key="t.targetSlug">
      <p class="crew-transport">{{ t.targetName }}</p>
      <EventCrewList :entries="t.crew ?? []" />
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * The links of an event in a proposal preview (#468): read-only, as they would be after an accept, with proposed rows,
 * rows to be removed and targets that are not in the graph marked by RelationListView.
 */
import { computed } from 'vue'
import RelationListView from '@/components/relation/RelationListView.vue'
import EventCrewList    from './EventCrewList.vue'
import type { RelationEntry, RelationStrategy } from '@/components/relation/RelationStrategy.ts'
import type { EventLinks, EventLinkSlot } from '@/composables/eventPreviewLinks.ts'
import type { EventKind } from '@/composables/useEventData.ts'
import { entityPath } from '../../../functions/_lib/bundle-package.ts'
import { parseNodeRef } from '../../../functions/_lib/entity-ref.ts'

const props = defineProps<{
  links:      EventLinks
  kind:       EventKind
  placeRoute: (slug: string) => string
}>()

/** A list view only asks its strategy where a row leads; '' for a row that leads nowhere. */
function leadsTo(route: (e: RelationEntry) => string): RelationStrategy {
  return { targetRoute: route } as RelationStrategy
}
const under = (prefix: string) => leadsTo(e => `${prefix}/${e.targetSlug}`)
const place = leadsTo(e => props.placeRoute(e.targetSlug))
const other = leadsTo(e => {
  const node = parseNodeRef(e.targetRef ?? '')
  return node ? entityPath(node.kind, node.key) ?? '' : ''
})

const lists = computed<{ slot: EventLinkSlot; label: string; strategy: RelationStrategy }[]>(() => [
  { slot: 'parent',       label: 'Del av',                   strategy: under('/events') },
  { slot: 'fromLocation', label: 'Fra sted',                 strategy: place },
  { slot: 'toLocation',   label: 'Til sted',                 strategy: place },
  { slot: 'atLocation',   label: 'Sted',                     strategy: place },
  { slot: 'fromStation',  label: 'Fra base',                 strategy: under('/station') },
  { slot: 'toStation',    label: 'Til base',                 strategy: under('/station') },
  { slot: 'atStation',    label: 'Base',                     strategy: under('/station') },
  { slot: 'transport',    label: 'Transportmidler',          strategy: under('/transport') },
  { slot: 'org',          label: 'Organisasjoner',           strategy: under('/organization') },
  { slot: 'unit',         label: 'Avdelinger',               strategy: under('/district') },
  { slot: 'district',     label: 'Distrikt',                 strategy: under('/district') },
  { slot: 'person',       label: props.kind === 'operation' ? 'Deltakere' : 'Involverte personer', strategy: under('/person') },
  { slot: 'subOperation', label: 'Deloperasjoner',           strategy: under('/events') },
  { slot: 'subIncident',  label: props.kind === 'operation' ? 'Hendelser i operasjonen' : 'Relaterte hendelser', strategy: under('/events') },
  { slot: 'other',        label: 'Andre koblinger',          strategy: other },
])

const crewed = computed(() => props.links.transport.filter(t => t.crew?.length))
</script>

<style scoped>
.section { margin-top: var(--space-lg); }
.section-heading {
  font-family: var(--font-sans);
  font-size: var(--size-caps);
  font-weight: 600;
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  color: var(--muted);
  margin-bottom: var(--space-sm);
}
.crew-transport { margin: 0 0 var(--space-xs); font-family: var(--font-sans); font-size: var(--size-body-ui); }
</style>
