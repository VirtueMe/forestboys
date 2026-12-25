<template>
  <div class="failed-parts" role="status" data-testid="failed-parts">
    <span>Dette kunne ikke lastes: {{ parts.join(', ') }}.<template v-if="canEdit"> Redigering er slått av til alt er lastet.</template></span>
    <button type="button" class="retry" @click="emit('retry')">Prøv igjen</button>
  </div>
</template>

<script setup lang="ts">
/** The parts of a page that failed to load on their own (#514, #530), with a retry. */
import { computed } from 'vue'
import { mayEdit } from '@/composables/useAuth.ts'

defineProps<{ parts: string[] }>()
const emit = defineEmits<{ retry: [] }>()

/** Who is told that editing is off: whoever has the edit mode to lose. */
const canEdit = computed(() => mayEdit())
</script>

<style scoped>
.failed-parts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm) var(--space-md);
  margin: var(--space-md) 0;
  padding: var(--space-sm) var(--space-md);
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--ink-soft);
}
.retry {
  font: inherit;
  min-height: 32px;
  padding: var(--space-xs) var(--space-md);
  color: var(--ink);
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  cursor: pointer;
}
.retry:hover { border-color: var(--focus); color: var(--focus); }
.retry:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
</style>
