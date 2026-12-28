<template>
  <div v-if="slug && slug !== 'new'" class="delete">
    <button type="button" class="delete-btn" data-testid="delete-btn" @click="open">Slett</button>
  </div>

  <AppModal v-model="asking" :title="`Slett ${noun}`" size="default">
    <div class="delete-body">
      <p v-if="loading" class="delete-text">Henter hva som følger med …</p>
      <template v-else-if="plan">
        <p v-if="plan.neverPublished" class="delete-text" data-testid="delete-confirm">
          «{{ plan.name }}» har aldri vært publisert og slettes helt. Den havner ikke i papirkurven og kan ikke gjenopprettes.
        </p>
        <p v-else class="delete-text" data-testid="delete-confirm">
          «{{ plan.name }}» flyttes til papirkurven. Du finner den under Admin › Slettede sider, og kan gjenopprette den derfra.
          Med den følger {{ summary }}. Bildefilene blir liggende.
          <template v-if="plan.unpublished">Endringene som ikke er publisert, følger også med og kommer tilbake om du gjenoppretter siden.</template>
        </p>
        <p v-if="plan.blockers.includes('published')" class="delete-blocker" role="alert" data-testid="delete-blocker">
          {{ nounCap }} er publisert. Avpubliser først, så besøkende ikke mister tilgangen uten forvarsel.
        </p>
        <p v-if="plan.blockers.includes('bundle')" class="delete-blocker" role="alert" data-testid="delete-blocker">
          Et åpent forslag berører {{ noun }}. Avgjør det først.
        </p>
      </template>
      <p v-if="error" class="delete-blocker" role="alert">{{ error }}</p>
      <div class="delete-actions">
        <button type="button" class="delete-btn is-plain" @click="asking = false">Avbryt</button>
        <button
          type="button" class="delete-btn"
          :disabled="busy || !plan || plan.blockers.length > 0"
          data-testid="delete-confirm-btn"
          @click="confirm"
        >
          Slett
        </button>
      </div>
    </div>
  </AppModal>
</template>

<script setup lang="ts">
/**
 * Delete an entity into the trash (#519): `GET /api/admin/<kind>/<slug>/delete` says what goes with it and what stops the
 * delete, `POST` does it. A published page has to be unpublished first. The page is left for the Registre afterwards.
 * The dialog names the kind («Slett personen») instead of saying «siden».
 */
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppModal from '@/components/AppModal.vue'
import { authFetch } from '@/composables/useAuth.ts'

const props = defineProps<{ kind: string; slug: string }>()

interface Plan {
  name: string; state: string; descriptions: number; images: number; crew: number
  relations: Record<string, number>; blockers: string[]
  /** Saved edits that are not published go to the trash with the page (#611). */
  unpublished?: boolean
  /** A page that was never published: nothing goes to the trash (#542, #611). */
  neverPublished?: boolean
}

const router  = useRouter()
const asking  = ref(false)
const loading = ref(false)
const busy    = ref(false)
const plan    = ref<Plan | null>(null)
const error   = ref('')

/** What the page is, in the definite form: «Slett personen». The URL kind names it. */
const NOUNS: Record<string, string> = {
  person: 'personen', unit: 'avdelingen', organization: 'organisasjonen', station: 'stasjonen', transport: 'fremkomstmidlet',
  event: 'hendelsen', location: 'stedet', equipment: 'utstyret', outline: 'oversikten',
}
const noun    = computed(() => NOUNS[props.kind] ?? 'siden')
const nounCap = computed(() => noun.value.charAt(0).toUpperCase() + noun.value.slice(1))

const relationCount = computed(() => Object.values(plan.value?.relations ?? {}).reduce((a, b) => a + b, 0))
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What goes with the page, in a sentence: «2 tekster, 5 relasjoner og 1 bilde». */
const summary = computed(() => {
  const p = plan.value
  if (!p) return ''
  const parts = [plural(p.descriptions, 'tekst', 'tekster'), plural(relationCount.value, 'relasjon', 'relasjoner')]
  if (p.crew > 0)   parts.push(plural(p.crew, 'mannskapsoppføring', 'mannskapsoppføringer'))
  if (p.images > 0) parts.push(plural(p.images, 'bilde', 'bilder'))
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} og ${parts[parts.length - 1]}` : parts[0]
})

const url = () => `/api/admin/${props.kind}/${encodeURIComponent(props.slug)}/delete`

async function open() {
  asking.value  = true
  loading.value = true
  plan.value    = null
  error.value   = ''
  try {
    const res  = await authFetch(url())
    const body = await res.json().catch(() => ({})) as { plan?: Plan; error?: string }
    if (!res.ok || !body.plan) throw new Error(body.error ?? `HTTP ${res.status}`)
    plan.value = body.plan
  } catch (err) {
    console.error('[DeleteButton]', err)
    error.value = 'Kunne ikke hente hva som følger med. Prøv igjen.'
  } finally {
    loading.value = false
  }
}

async function confirm() {
  busy.value  = true
  error.value = ''
  try {
    const res = await authFetch(url(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    const body = await res.json().catch(() => ({})) as { error?: string }
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
    asking.value = false
    await router.push('/registre')
  } catch (err) {
    console.error('[DeleteButton]', err)
    error.value = 'Kunne ikke slette. Ingenting er slettet.'
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.delete { display: flex; align-items: center; }

.delete-btn {
  padding: var(--space-xs) var(--space-md);
  font-family: var(--font-sans);
  font-size: var(--size-caps);
  font-weight: 600;
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  color: var(--faded-red);
  background: transparent;
  border: 1px solid var(--faded-red);
  border-radius: var(--radius-sm);
  cursor: pointer;
}
.delete-btn.is-plain { color: var(--ink); border-color: var(--ink); }
.delete-btn:disabled { opacity: 0.5; cursor: default; }

.delete-body    { padding: var(--space-md) var(--space-md) 0; }   /* AppModal adds the space under */
.delete-text    { margin: 0 0 var(--space-md); font-family: var(--font-serif); }
.delete-blocker { margin: 0 0 var(--space-md); color: var(--faded-red); font-family: var(--font-sans); font-size: var(--size-label); }
.delete-actions { display: flex; justify-content: flex-end; gap: var(--space-sm); }
</style>
