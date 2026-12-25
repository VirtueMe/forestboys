<template>
  <div v-if="available" class="draft-filter" role="group" aria-label="Status" data-testid="draft-filter">
    <button
      v-for="o in options"
      :key="o.value"
      type="button"
      class="opt"
      :class="{ active: shown === o.value }"
      :aria-pressed="shown === o.value"
      :data-testid="`draft-filter-${o.value}`"
      @click="chosen = o.value"
    >
      {{ o.label }}
    </button>
  </div>
</template>

<script setup lang="ts">
/** The status filter of a list: Alle / Utkast / Publiserte, and Endret where the list marks it. Editors and admins only (#373). */
import { computed } from 'vue'
import { useDraftFilter } from '@/composables/useDraftFilter.ts'
import { DRAFT_FILTER_OPTIONS } from '@/utils/draftFilter.ts'

const props = defineProps<{ changes?: boolean }>()
const { chosen, available, active: shown } = useDraftFilter({ changes: props.changes })
const options = computed(() => DRAFT_FILTER_OPTIONS.filter(o => props.changes || o.value !== 'changed'))
</script>

<style scoped>
.draft-filter {
  display: flex;
  border: 1px solid var(--rule);
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--paper-raised);
}
.opt {
  flex: 1;
  padding: var(--space-xs) var(--space-sm);
  font-family: var(--font-sans);
  font-size: var(--size-caps);
  font-weight: 600;
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  color: var(--muted);
  background: transparent;
  border: none;
  border-right: 1px solid var(--rule);
  cursor: pointer;
}
.opt:last-child { border-right: none; }
.opt.active     { color: var(--ink); background: var(--paper-sunken); box-shadow: inset 0 -2px 0 var(--faded-red); }
</style>
