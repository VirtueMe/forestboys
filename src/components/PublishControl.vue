<template>
  <div v-if="state" class="publish" data-testid="publish-control">
    <span class="state-badge" :class="`is-${state}`" data-testid="state-badge">
      {{ state === 'draft' ? 'Utkast' : 'Publisert' }}
    </span>
    <button
      v-if="!(state === 'draft' && elsewhere)"
      type="button"
      class="publish-btn"
      :class="{ 'is-unpublish': state === 'published' }"
      :disabled="busy"
      data-testid="publish-btn"
      @click="onClick"
    >
      {{ state === 'draft' ? 'Publiser' : 'Avpubliser' }}
    </button>
    <span v-if="error" class="publish-error" role="alert">{{ error }}</span>
  </div>

  <AppModal v-model="confirming" title="Avpubliser" size="default">
    <div class="confirm-body">
      <p class="confirm-text" data-testid="unpublish-confirm">
        Besøkende slutter å se denne siden.
        <template v-if="linked > 0">
          {{ linked === 1 ? 'En publisert side lenker' : `${linked} publiserte sider lenker` }} til den.
          Lenkene vises ikke for besøkende, men redaktører ser dem fortsatt.
        </template>
        <template v-else>Ingen publiserte sider lenker til den.</template>
        Endringene dine beholdes, og du kan publisere siden igjen.
      </p>
      <p v-if="error" class="publish-error" role="alert">{{ error }}</p>
      <div class="confirm-actions">
        <button type="button" class="publish-btn" @click="confirming = false">Avbryt</button>
        <button type="button" class="publish-btn is-unpublish" :disabled="busy" data-testid="unpublish-confirm-btn" @click="set('draft')">
          Avpubliser
        </button>
      </div>
    </div>
  </AppModal>
</template>

<script setup lang="ts">
/**
 * The state badge and the Publish / Unpublish button of an entity (#373, state model #372).
 * The state is read through the named query `admin.entityState` (editor only) and written by
 * `PUT /api/admin/<kind>/<slug>/state`. Unpublishing asks first and says how many published pages
 * link here, because a visitor stops seeing those links. Renders nothing until the state is known.
 */
import { inject, ref, watch } from 'vue'
import { PublishElsewhereKey } from '@/composables/publishElsewhere.ts'
import AppModal from '@/components/AppModal.vue'
import { readQuery } from '@/composables/useNeo4j.ts'
import { authFetch } from '@/composables/useAuth.ts'
import type { EntityState as State } from '@/types/idb.ts'

const props = defineProps<{ kind: string; slug: string }>()
const elsewhere = inject(PublishElsewhereKey, ref(false))

const state      = ref<State | null>(null)
const busy       = ref(false)
const confirming = ref(false)
const linked     = ref(0)
const error      = ref('')

// A page that is kept alive changes slug without a new instance: an answer for the page left must not land on this one.
let loadId = 0

async function load() {
  const mine = ++loadId
  state.value = null
  if (!props.slug || props.slug === 'new') return
  try {
    const rows = await readQuery<{ state: State }>('admin.entityState', { kind: props.kind, slug: props.slug })
    if (mine === loadId) state.value = rows[0]?.state ?? null
  } catch (err) {
    console.error('[PublishControl]', err)
  }
}
watch(() => [props.kind, props.slug], load, { immediate: true })

async function onClick() {
  if (state.value === 'draft') return set('published')
  try {
    const rows = await readQuery<{ linked: number }>('admin.entityLinkedFrom', { kind: props.kind, slug: props.slug })
    linked.value = Number(rows[0]?.linked ?? 0)
  } catch (err) {
    console.error('[PublishControl]', err)
    linked.value = 0
  }
  confirming.value = true
}

async function set(next: State) {
  busy.value  = true
  error.value = ''
  try {
    const res = await authFetch(`/api/admin/${props.kind}/${encodeURIComponent(props.slug)}/state`, {
      method:  'PUT',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ state: next }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      if (res.status === 409 && body.error) { error.value = body.error; return }
      throw new Error(`HTTP ${res.status}`)
    }
    state.value = next
    confirming.value = false
  } catch (err) {
    console.error('[PublishControl]', err)
    error.value = 'Kunne ikke endre status. Prøv igjen.'
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.publish {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  margin-left: auto;
}

.state-badge {
  padding: 2px var(--space-sm);
  font-family: var(--font-sans);
  font-size: var(--size-caps);
  font-weight: 600;
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  border: 1px solid var(--rule);
  border-radius: var(--radius-sm);
  color: var(--muted);
}
.state-badge.is-draft {
  color: var(--faded-red);
  border-color: var(--faded-red);
}

.publish-btn {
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
.publish-btn.is-unpublish { color: var(--faded-red); border-color: var(--faded-red); }
.publish-btn:disabled     { opacity: 0.5; cursor: default; }

.publish-error { color: var(--faded-red); font-family: var(--font-sans); font-size: var(--size-label); }
.confirm-body    { padding: var(--space-md) var(--space-md) 0; }   /* AppModal adds the space under */
.confirm-text    { margin: 0 0 var(--space-md); font-family: var(--font-serif); }
.confirm-actions { display: flex; justify-content: flex-end; gap: var(--space-sm); }
</style>
