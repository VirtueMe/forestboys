<template>
  <ul v-if="shown.length" class="changes">
    <li v-for="c in shown" :key="c.key" class="change" :class="`is-${c.action}`" data-testid="change-mark">
      <span class="change-what">{{ WORDS[c.action] }}</span>
      <span v-if="named || c.action === 'remove'" class="change-label">{{ c.label }}</span>
      <span v-if="c.by" class="change-by">{{ c.by.name }}, {{ when(c.by.at) }}</span>
      <details v-if="c.published" class="change-published">
        <summary>Publisert</summary>
        <p>{{ c.published }}</p>
      </details>
      <span v-else-if="c.action === 'change'" class="change-by">Publisert: tomt</span>
      <button type="button" class="change-undo" :disabled="busy" :aria-label="`Angre endringen av ${c.label}`" @click="undo(c.key)">
        Angre
      </button>
    </li>
    <li v-if="error" class="change-error" role="alert">{{ error }}</li>
  </ul>
</template>

<script setup lang="ts">
/** The saved, unpublished changes of one place on the page, each with who made it, the published value and its undo. */
import { computed, ref } from 'vue'
import { useChangeMarks } from '@/composables/useChangeMarks.ts'
import { useSaveRegistry } from '@/composables/useSaveRegistry.ts'
import type { Change } from '@/utils/relationChanges.ts'

const props = defineProps<{
  at:      Change['at']
  /** One field or row; left out, all of them at this place. */
  target?: string
  /** Only the removed rows, which have no row of their own to be marked on. */
  removed?: boolean
  /** Say what each is about: they are not next to it. */
  named?:  boolean
}>()

const WORDS = { add: 'Nytt', change: 'Endret', remove: 'Fjernet' }

const marks    = useChangeMarks()
const registry = useSaveRegistry()
const busy     = ref(false)
const error    = ref('')

const shown = computed(() => (marks?.changes() ?? []).filter(c => c.at === props.at
  && (props.target === undefined || c.target === props.target)
  && (props.removed === undefined || (c.action === 'remove' && c.label !== 'Beskrivelse') === props.removed)))

const when = (at: string) => new Date(at).toLocaleString('nb-NO', { dateStyle: 'short', timeStyle: 'short' })

async function undo(key: string) {
  error.value = ''
  // Undoing reads the page again, which would drop what is typed and not saved.
  registry?.flushAll()
  if (registry?.dirtyCount.value) {
    error.value = `Lagre eller angre først: ${registry.dirtyLabels.value.join(', ')}.`
    return
  }
  busy.value = true
  try {
    error.value = await marks!.undo(key) ?? ''
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.changes {
  list-style: none;
  margin: var(--space-xs) 0;
  padding: 0;
  font-family: var(--font-sans);
  font-size: var(--size-label);
}
.change {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-xs) var(--space-sm);
  padding: var(--space-xs) var(--space-sm);
  background: var(--paper-sunken);
  border-left: 2px solid var(--ink-soft);
}
.change + .change { margin-top: 2px; }
.change-what      { font-weight: 600; color: var(--ink); }
.change-label     { color: var(--ink); }
.is-remove .change-label { text-decoration: line-through; }
.change-by        { color: var(--ink-soft); }
.change-published { color: var(--ink-soft); }
.change-published summary { cursor: pointer; text-decoration: underline; text-underline-offset: 3px; }
.change-published p { margin: var(--space-xs) 0 0; white-space: pre-wrap; color: var(--ink); }
.change-undo {
  margin-left: auto;
  padding: 0;
  font: inherit;
  color: var(--faded-red);
  background: none;
  border: 0;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}
.change-undo:disabled { opacity: 0.5; cursor: default; }
.change-error { margin-top: var(--space-xs); color: var(--danger); }
</style>
