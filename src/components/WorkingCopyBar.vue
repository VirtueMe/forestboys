<template>
  <div v-if="working.state.pending || error" class="working" data-testid="working-bar">
    <p v-if="working.state.pending" class="working-text">
      Lagrede endringer som ikke er publisert.
      <span v-if="latest" class="working-by">Sist lagret av {{ latest.name }}, {{ when(latest.at) }}.</span>
    </p>
    <div v-if="working.state.pending" class="working-actions">
      <template v-if="confirming">
        <span class="working-by">Forkaste alle endringene?</span>
        <button type="button" class="working-btn" @click="confirming = false">Avbryt</button>
        <button type="button" class="working-btn is-danger" :disabled="busy" data-testid="discard-confirm-btn" @click="run('discard')">Forkast</button>
      </template>
      <template v-else>
        <button v-if="!working.state.stub" type="button" class="working-btn" :disabled="busy" data-testid="discard-btn" @click="confirming = true">Forkast</button>
        <button type="button" class="working-btn is-primary" :disabled="busy" data-testid="publish-changes-btn" @click="run('publish')">
          Publiser endringer
        </button>
      </template>
    </div>
    <p v-if="error" class="working-error" role="alert">{{ error }}</p>
  </div>
</template>

<script setup lang="ts">
/**
 * What an editor's page says when it shows saved edits that visitors do not see yet (#540), with the way to publish or
 * discard them. Publishing takes the version the page has seen, so what someone else saved since is not published unseen.
 */
import { computed, ref, watch } from 'vue'
import { useSaveRegistry } from '@/composables/useSaveRegistry.ts'
import type { WorkingCopyHandle } from '@/composables/useWorkingCopy.ts'

const props = defineProps<{ working: WorkingCopyHandle }>()
/** Published or discarded: the page reads the entity again. `from` is the slug it was asked for, `now` the one it has. */
const emit = defineEmits<{ done: [from: string, now: string] }>()

const registry   = useSaveRegistry()
const busy       = ref(false)
const confirming = ref(false)
const error      = ref('')
const latest     = computed(() => props.working.state.editors.at(-1))

watch(() => props.working.state.slug, () => { error.value = ''; confirming.value = false })

const when = (at: string) => new Date(at).toLocaleString('nb-NO', { dateStyle: 'short', timeStyle: 'short' })

async function run(action: 'publish' | 'discard') {
  confirming.value = false
  error.value = ''
  registry?.flushAll()
  if (registry?.dirtyCount.value) {
    error.value = `Lagre eller angre først: ${registry.dirtyLabels.value.join(', ')}.`
    return
  }
  busy.value = true
  // The reader may have gone on to another page by the time the answer is here.
  const from = props.working.state.slug
  try {
    const out = await props.working.finish(action)
    if ('error' in out) {
      error.value = out.error
      if (out.moved) emit('done', from, from)
    } else emit('done', from, out.slug)
  } catch (e) {
    if (props.working.state.slug === from) error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.working {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm) var(--space-md);
  padding: var(--space-sm) var(--space-md);
  background: var(--paper-sunken);
  border-bottom: 1px solid var(--rule);
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--ink);
}
.working-text    { flex: 1 1 16rem; margin: 0; }
.working-by      { color: var(--ink-soft); }
.working-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-sm); margin-left: auto; }
.working-btn {
  padding: var(--space-xs) var(--space-md);
  font-family: var(--font-sans);
  font-size: var(--size-caps);
  font-weight: 600;
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  color: var(--ink);
  background: transparent;
  border: 1px solid var(--ink);
  border-radius: var(--radius-sm);
  cursor: pointer;
}
.working-btn.is-primary { color: var(--paper); background: var(--faded-red); border-color: var(--faded-red); }
.working-btn.is-danger  { color: var(--faded-red); border-color: var(--faded-red); }
.working-btn:disabled   { opacity: 0.5; cursor: default; }
.working-error { flex-basis: 100%; margin: 0; color: var(--danger); }
</style>
