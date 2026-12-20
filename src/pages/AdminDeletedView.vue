<template>
  <div class="admin-deleted">
    <header class="header">
      <h1 class="title">Slettede sider</h1>
      <p class="lead">
        Det som er slettet ligger her til det gjenopprettes eller slettes for godt. Adressen er holdt av så lenge siden ligger her.
      </p>
    </header>

    <div v-if="loading" class="status">Laster…</div>
    <div v-else-if="loadError" class="status error">{{ loadError }}</div>
    <p v-else-if="!rows.length" class="status" data-testid="deleted-empty">Papirkurven er tom.</p>
    <ul v-else class="list">
      <li v-for="row in rows" :key="rowKey(row)" class="row" data-testid="deleted-row">
        <div class="row-main">
          <div class="row-head">
            <span class="row-title">{{ row.name }}</span>
            <span class="row-kind">{{ KIND_LABEL[row.kind] ?? row.kind }}</span>
          </div>
          <div class="row-meta">
            <span>{{ row.slug }}</span>
            <span>slettet {{ when(row.deletedAt) }}<template v-if="row.deletedBy"> av {{ row.deletedBy }}</template></span>
            <span>{{ row.descriptions }} {{ row.descriptions === 1 ? 'tekst' : 'tekster' }}</span>
            <span>{{ row.relations }} {{ row.relations === 1 ? 'relasjon' : 'relasjoner' }}</span>
            <span v-if="row.images">{{ row.images }} {{ row.images === 1 ? 'bilde' : 'bilder' }}</span>
          </div>
          <p v-if="notes[rowKey(row)]" class="row-note" role="status">{{ notes[rowKey(row)] }}</p>
        </div>
        <div class="row-actions">
          <button type="button" class="btn" :disabled="busyKey === rowKey(row)" data-testid="restore-btn" @click="restore(row)">
            Gjenopprett
          </button>
          <button type="button" class="btn is-danger" :disabled="busyKey === rowKey(row)" data-testid="purge-btn" @click="ask(row)">
            Slett for godt
          </button>
        </div>
      </li>
    </ul>
    <p v-if="actionError" class="status error" role="alert">{{ actionError }}</p>
    <p v-if="notice" class="status" role="status" data-testid="purge-notice">{{ notice }}</p>
  </div>

  <AppModal :model-value="asking !== null" title="Slett for godt" @update:model-value="asking = null">
    <div class="confirm-body">
      <p v-if="asking" class="confirm-text" data-testid="purge-confirm">
        «{{ asking.name }}» slettes for godt og kan ikke hentes tilbake. Adressen blir ledig.
        {{ withImages ? 'Bilder som ikke brukes andre steder slettes med filene.' : 'Bildefilene blir liggende.' }}
      </p>
      <label v-if="asking && asking.images > 0" class="confirm-check">
        <input v-model="withImages" type="checkbox" data-testid="purge-images" />
        <span>Slett bildene også ({{ asking.images }})</span>
      </label>
      <div class="confirm-actions">
        <button type="button" class="btn" @click="asking = null">Avbryt</button>
        <button type="button" class="btn is-danger" data-testid="purge-confirm-btn" @click="purge">Slett for godt</button>
      </div>
    </div>
  </AppModal>
</template>

<script setup lang="ts">
/** The trash (#519): the deleted entities, newest first, with Gjenopprett and Slett for godt. Admins only. docs/TRASH.md. */
import { onMounted, reactive, ref } from 'vue'
import AppModal from '@/components/AppModal.vue'
import { authFetch } from '@/composables/useAuth.ts'

interface Row {
  kind: string; slug: string; at: string; name: string; deletedAt: string; deletedBy: string
  descriptions: number; relations: number; images: number; crew: number
}

const KIND_LABEL: Record<string, string> = {
  person: 'Person', unit: 'Avdeling', organization: 'Organisasjon', station: 'Stasjon', transport: 'Fremkomstmiddel',
  event: 'Hendelse', location: 'Sted', equipment: 'Utstyr', outline: 'Oversikt',
}

const rows        = ref<Row[]>([])
const loading     = ref(true)
const loadError   = ref('')
const actionError = ref('')
const busyKey     = ref('')
const asking      = ref<Row | null>(null)
const withImages  = ref(false)
const notice      = ref('')
const notes       = reactive<Record<string, string>>({})

const rowKey = (r: Row) => `${r.kind}/${r.slug}/${r.at}`
const path   = (r: Row) => `/api/admin/deleted/${r.kind}/${encodeURIComponent(r.slug)}/${r.at}`
const when   = (iso: string) => new Date(iso).toLocaleString('nb-NO', { dateStyle: 'medium', timeStyle: 'short' })

async function load() {
  try {
    const res  = await authFetch('/api/admin/deleted')
    const body = await res.json().catch(() => ({})) as { deleted?: Row[]; error?: string }
    if (!res.ok || !body.deleted) throw new Error(body.error ?? `HTTP ${res.status}`)
    rows.value = body.deleted
  } catch (e) {
    loadError.value = (e as Error).message
  } finally {
    loading.value = false
  }
}

async function restore(row: Row) {
  busyKey.value = rowKey(row)
  actionError.value = ''
  try {
    const res  = await authFetch(`${path(row)}/restore`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    const body = await res.json().catch(() => ({})) as { error?: string; skipped?: { type: string }[] }
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
    const left = body.skipped?.length ?? 0
    rows.value = rows.value.filter(r => rowKey(r) !== rowKey(row))
    if (left) actionError.value = `«${row.name}» er gjenopprettet som utkast. ${left} ${left === 1 ? 'relasjon' : 'relasjoner'} til sider som er borte, ble ikke tatt med.`
  } catch (e) {
    actionError.value = (e as Error).message
  } finally {
    busyKey.value = ''
  }
}

function ask(row: Row) {
  withImages.value = false      // the photos go only when asked for, every time
  asking.value = row
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

async function purge() {
  const row = asking.value
  if (!row) return
  const images = withImages.value
  asking.value = null
  busyKey.value = rowKey(row)
  actionError.value = ''
  notice.value = ''
  try {
    const res = await authFetch(`${path(row)}${images ? '?images=1' : ''}`, { method: 'DELETE' })
    const body = await res.json().catch(() => ({})) as { error?: string; images?: { deleted: number; kept: number } }
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
    rows.value = rows.value.filter(r => rowKey(r) !== rowKey(row))
    if (body.images) {
      const { deleted, kept } = body.images
      notice.value = `${plural(deleted, 'bilde', 'bilder')} slettet`
        + (kept ? `, ${plural(kept, 'bilde', 'bilder')} beholdt fordi de brukes andre steder` : '') + '.'
    }
  } catch (e) {
    actionError.value = (e as Error).message
  } finally {
    busyKey.value = ''
  }
}

onMounted(load)
</script>

<style scoped>
.admin-deleted {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  background: var(--paper);
  padding: 24px;
  max-width: 1000px;
  margin: 0 auto;
  width: 100%;
}
.header { margin-bottom: 20px; }
.title  { font-size: 20px; margin: 0 0 6px; color: var(--ink); }
.lead   { margin: 0; font-size: 13px; color: var(--muted); }

.status { padding: 24px; font-size: 13px; color: var(--muted); text-align: center; }
.error  { color: var(--faded-red); }

.list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
.row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 12px;
  padding: 12px 14px;
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 6px;
}
.row-head  { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.row-title { font-size: 14px; font-weight: 600; color: var(--ink); }
.row-kind  { font-size: 10px; font-family: monospace; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
.row-meta  { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 4px; font-size: 12px; color: var(--muted); }
.row-note  { margin: 6px 0 0; font-size: 12px; color: var(--ink-soft); }
.row-actions { display: flex; align-items: center; gap: 8px; }

.btn {
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  color: var(--ink);
  background: transparent;
  border: 1px solid var(--ink);
  border-radius: 4px;
  cursor: pointer;
}
.btn.is-danger { color: var(--faded-red); border-color: var(--faded-red); }
.btn:disabled  { opacity: 0.5; cursor: default; }

.confirm-body    { padding: var(--space-md) var(--space-md) 0; }   /* AppModal adds the space under */
.confirm-text    { margin: 0 0 var(--space-md); font-family: var(--font-serif); }
.confirm-check   { display: flex; align-items: center; gap: var(--space-sm); margin: 0 0 var(--space-md); font-family: var(--font-sans); font-size: var(--size-label); color: var(--ink); cursor: pointer; }
.confirm-actions { display: flex; justify-content: flex-end; gap: var(--space-sm); }

@media (max-width: 600px) {
  .row { grid-template-columns: 1fr; }
  .row-actions { flex-wrap: wrap; }
}
</style>
