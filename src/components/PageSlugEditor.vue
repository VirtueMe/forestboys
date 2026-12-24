<template>
  <section class="section">
    <h2 class="section-heading"><label :for="`edit-${kind}-slug`">Slug</label></h2>
    <SlugField
      :id="`edit-${kind}-slug`"
      ref="slugField"
      v-model="draft"
      :saved="current"
      :own="slug"
      :query="`slug.${kind}`"
      taken-message="Slug finnes allerede."
    />
    <div v-if="dirty" class="slug-actions">
      <button type="button" class="slug-save" :disabled="busy || !slugField?.usable" @click="ask">
        {{ busy ? 'Vent…' : 'Lagre' }}
      </button>
      <button type="button" class="slug-revert" :disabled="busy" @click="revert">Angre</button>
    </div>
    <p v-if="error" class="slug-error">{{ error }}</p>
    <template v-if="pending">
      <p class="slug-note">Adressen endres ikke før du publiserer.</p>
      <ChangeMarks at="field" target="slug" />
    </template>
    <RenameConfirm
      v-model="open"
      :plan="plan"
      :route="PREFIX[kind]"
      confirm-label="Endre adressen"
      :warning="warning"
      :busy="busy"
      @confirm="rename"
    />
  </section>
</template>

<script setup lang="ts">
/**
 * PageSlugEditor — change a page's address (#456, #287). It has a button of its own and not the other editors' save:
 * they write to the slug the page has, so after a rename the page is loaded again under the new one. Where the page
 * keeps track of unsaved changes, the rename waits until there are none, since loading again would drop them.
 */
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import SlugField from '@/components/SlugField.vue'
import RenameConfirm from '@/components/RenameConfirm.vue'
import { authFetch } from '@/composables/useAuth.ts'
import ChangeMarks from '@/components/ChangeMarks.vue'
import type { Send } from '@/composables/useWorkingCopy.ts'
import { useSaveRegistry } from '@/composables/useSaveRegistry.ts'
import type { RenamePreview } from '@/utils/renameSummary.ts'

/** The kinds with an edit pane of their own page; an event renames with its other fields. */
type Kind = 'person' | 'organization' | 'unit' | 'station' | 'transport' | 'location' | 'equipment' | 'outline'
// The address the reader sees. Not `KIND_ROUTES`: that has `/map/` for a location, its other address.
const PREFIX: Record<Kind, string> = {
  person: '/person/', organization: '/organization/', unit: '/district/', station: '/station/',
  transport: '/transport/', location: '/location/', equipment: '/equipment/', outline: '/outlines/',
}

const props = defineProps<{
  kind: Kind
  slug: string
  /** How the page saves, when its changes wait to be published (#539): the rename then does too. */
  send?: Send
  /** The address saved and not yet published. */
  pending?: string | null
}>()
/** The address as the editor last saved it. */
const current = computed(() => props.pending ?? props.slug)
const warning = computed(() => {
  if (props.send) return 'Adressen endres når du publiserer.'
  return registry ? undefined : 'Siden lastes på nytt: ulagrede endringer i de andre feltene går tapt.'
})

const route    = useRoute()
const router   = useRouter()
const registry = useSaveRegistry()

const slugField = ref<InstanceType<typeof SlugField> | null>(null)
const draft = ref(current.value)
const busy  = ref(false)
const error = ref<string | null>(null)
const open  = ref(false)
const plan  = ref<RenamePreview | null>(null)

watch(current, (s) => { draft.value = s; error.value = null })
watch(draft, () => { error.value = null })

const dirty = computed(() => draft.value !== current.value)

function revert() {
  draft.value = current.value
  slugField.value?.lock()
}

/** Whether something on the page is not saved; says so where it is. */
function unsaved(): boolean {
  registry?.flushAll()
  if (!registry?.dirtyCount.value) return false
  error.value = `Lagre eller angre først: ${registry.dirtyLabels.value.join(', ')}.`
  return true
}

/** Both calls: the draft goes as it is, and an answer that is not ok is shown as it is. */
async function post<T>(action: 'rename-preview' | 'rename'): Promise<T | null> {
  busy.value  = true
  error.value = null
  try {
    const res = await (props.send ?? authFetch)(`/api/admin/${props.kind}/${encodeURIComponent(props.slug)}/${action}`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ slug: draft.value.trim() }),
    })
    const out = await res.json().catch(() => ({})) as T & { error?: string }
    if (res.ok) return out
    error.value = out.error ?? `HTTP ${res.status}`
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
  return null
}

/** Nothing is written by the question. */
async function ask() {
  if (unsaved()) return
  // Back to the published address: nothing changes by it, so there is nothing to ask about.
  if (draft.value.trim() === props.slug) return void await rename()
  const preview = await post<RenamePreview>('rename-preview')
  if (!preview) return
  plan.value = preview
  open.value = true
}

async function rename() {
  open.value = false
  if (unsaved()) return
  const done = await post<{ slug: string; saved?: boolean }>('rename')
  // Saved for later, the page stays where it is. Else: the same route with the new slug, so /location/ stays /location/.
  if (done && !done.saved) await router.replace({ params: { ...route.params, slug: done.slug }, query: route.query, hash: route.hash })
}
</script>

<style scoped>
.section { padding: var(--space-md); }
.section-heading {
  font-family: var(--font-sans);
  font-size: var(--size-caps);
  font-weight: 600;
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  color: var(--muted);
  margin: 0 0 var(--space-md);
}
.slug-actions { display: flex; gap: var(--space-md); margin-top: var(--space-sm); }
.slug-save {
  padding: var(--space-sm) var(--space-md);
  font-family: var(--font-sans);
  font-size: var(--size-body-ui);
  background: var(--faded-red);
  color: var(--paper);
  border: none;
  border-radius: var(--radius-md);
  cursor: pointer;
}
.slug-save:disabled { background: var(--paper); color: var(--muted); cursor: not-allowed; }
.slug-revert {
  background: none;
  border: none;
  font-family: var(--font-sans);
  font-size: var(--size-body-ui);
  color: var(--ink-soft);
  text-decoration: underline;
  cursor: pointer;
}
.slug-note {
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--ink-soft);
  margin: var(--space-sm) 0 0;
}
.slug-error {
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--danger);
  margin: var(--space-sm) 0 0;
}
</style>
