<template>
  <p class="section-empty" :class="{ 'is-failed': failed.includes(part) }">{{ failed.includes(part) ? 'Kunne ikke lastes.' : text }}</p>
</template>

<script setup lang="ts">
/**
 * The empty note of a section that is drawn from one part of the load (#514). «Ingen lenker registrert ennå.» is true when the
 * query answered with no rows, and false when it did not answer: then the section says it could not be loaded.
 * The class is the section's own `.section-empty`, so each pane keeps styling its empty note.
 */
import { useFailedParts } from '@/composables/useFailedParts.ts'
import type { PartName } from '@/utils/settled.ts'

defineProps<{
  /** The part this section is drawn from: `PART.links`, … (src/utils/settled.ts). */
  part: PartName
  /** What the section says when the part loaded and is empty. */
  text: string
}>()

const { failed } = useFailedParts()
</script>
