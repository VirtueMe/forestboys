<template>
  <div class="admin-sources">
    <header class="header">
      <h1 class="title">Kilder</h1>
      <input
        v-model="query"
        type="search"
        placeholder="Søk tittel…"
        class="search"
      />
    </header>

    <div v-if="loading" class="status">Laster…</div>
    <div v-else-if="error" class="status error">{{ error }}</div>
    <template v-else>
      <div class="meta">{{ total }} treff</div>
      <ul class="list">
        <li v-for="row in rows" :key="row.id" class="row">
          <div class="row-main">
            <div class="row-head">
              <RouterLink v-if="hasSourcePage(row.type)" :to="sourcePagePath(row.id)" class="row-title">{{ row.title || row.id }}</RouterLink>
              <span v-else class="row-title">{{ row.title || row.id }}</span>
              <span class="row-type">{{ row.type || '—' }}</span>
              <span
                class="row-license"
                :class="`license-${licenseClass(row.license)}`"
                :title="row.attribution ? `Attribusjon: ${row.attribution}` : 'Lisens'"
              >{{ normalizeLicense(row.license) }}</span>
              <span
                class="row-usage"
                :class="{ 'usage-zero': row.usage === 0 }"
                :title="`Referert fra ${row.usage} sted(er)`"
              >{{ row.usage }} bruk</span>
            </div>
            <div class="row-meta">
              <span v-if="row.authorFreeText" class="row-author">{{ row.authorFreeText }}</span>
              <span v-if="row.attribution" class="row-attr">{{ row.attribution }}</span>
              <a
                v-if="row.url"
                :href="row.url"
                target="_blank"
                rel="noopener noreferrer"
                class="row-url"
              >{{ row.url }} ↗</a>
            </div>
          </div>
          <div class="row-actions">
            <button type="button" class="btn-ghost" @click="startEdit(row)">Rediger</button>
            <button
              type="button"
              class="btn-delete"
              :disabled="row.usage > 0 || deletingId === row.id"
              :title="row.usage > 0 ? 'Kilden brukes og kan ikke slettes' : 'Slett'"
              @click="confirmDelete(row)"
            >
              {{ deletingId === row.id ? 'Sletter…' : 'Slett' }}
            </button>
          </div>
          <div v-if="editingId === row.id" class="row-edit">
            <SourceEditForm
              :source="row"
              @saved="onSaved"
              @cancel="editingId = null"
            />
          </div>
        </li>
      </ul>

      <nav v-if="total > limit" class="pager">
        <button class="pager-btn" :disabled="offset === 0" @click="prev">‹ Forrige</button>
        <span class="pager-range">{{ offset + 1 }}–{{ Math.min(offset + limit, total) }} av {{ total }}</span>
        <button class="pager-btn" :disabled="offset + limit >= total" @click="next">Neste ›</button>
      </nav>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { authFetch } from '@/composables/useAuth.ts'
import SourceEditForm from '@/components/SourceEditForm.vue'
import { hasSourcePage, sourcePagePath } from '@/utils/sourcePath.ts'
import { normalizeLicense, LICENSE_REF_COPYRIGHT, NOASSERTION } from '@/utils/licenseForDomain.ts'

interface Row {
  id:             string
  title:          string | null
  url:            string | null
  authorFreeText: string | null
  type:           string | null
  license:        string | null
  attribution:    string | null
  usage:          number
}

const query     = ref('')
const limit     = 50
const offset    = ref(0)
const rows      = ref<Row[]>([])
const total     = ref(0)
const loading   = ref(true)
const error     = ref<string | null>(null)
const editingId = ref<string | null>(null)
const deletingId = ref<string | null>(null)

let searchTimer: number | undefined

async function load() {
  loading.value = true
  error.value = null
  try {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset.value) })
    if (query.value) params.set('q', query.value)
    const res = await authFetch(`/api/admin/sources?${params}`)
    const body = await res.json() as { rows?: Row[]; total?: number; error?: string }
    if (!res.ok) {
      error.value = body.error ?? `HTTP ${res.status}`
      return
    }
    rows.value  = body.rows ?? []
    total.value = body.total ?? 0
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
  }
}

watch(query, () => {
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    offset.value = 0
    void load()
  }, 200)
})

void load()

function next() { offset.value += limit; void load() }
function prev() { offset.value = Math.max(0, offset.value - limit); void load() }

function startEdit(row: Row) {
  editingId.value = editingId.value === row.id ? null : row.id
}

function onSaved(updated: {
  id: string; title: string | null; url: string | null;
  authorFreeText: string | null;
  license?: string | null; attribution?: string | null;
}) {
  const r = rows.value.find(x => x.id === updated.id)
  if (r) {
    r.title          = updated.title
    r.url            = updated.url
    r.authorFreeText = updated.authorFreeText
    if (updated.license    !== undefined) r.license     = updated.license
    if (updated.attribution !== undefined) r.attribution = updated.attribution
  }
  editingId.value = null
}

function licenseClass(lic: string | null): string {
  const n = normalizeLicense(lic)
  if (n === NOASSERTION)           return 'unknown'
  if (n === LICENSE_REF_COPYRIGHT) return 'copyright'
  if (n.startsWith('CC-') || n.startsWith('CC0'))  return 'cc'
  return 'other'
}

async function confirmDelete(row: Row) {
  if (row.usage > 0) return
  if (!window.confirm(`Slett "${row.title || row.id}"?`)) return

  deletingId.value = row.id
  try {
    const res = await authFetch(`/api/admin/sources/${encodeURIComponent(row.id)}`, { method: 'DELETE' })
    if (!res.ok) {
      const body = await res.json().catch(() => ({})) as { error?: string }
      error.value = body.error ?? `HTTP ${res.status}`
      return
    }
    rows.value = rows.value.filter(r => r.id !== row.id)
    total.value = Math.max(0, total.value - 1)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    deletingId.value = null
  }
}
</script>

<style scoped>
.admin-sources {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  background: var(--paper);
  padding: 24px;
  max-width: 1000px;
  margin: 0 auto;
  width: 100%;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
  flex-wrap: wrap;
}

.title {
  font-size: 24px;
  font-weight: 700;
  color: var(--focus);
  margin: 0;
}

.search {
  flex: 1;
  max-width: 320px;
  padding: 9px 12px;
  font-size: 14px;
  color: var(--ink);
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 6px;
  font-family: inherit;
  box-sizing: border-box;
}
.search:focus { outline: 2px solid var(--focus); outline-offset: -1px; border-color: var(--focus); }

.status { padding: 24px; font-size: 13px; color: var(--muted); text-align: center; }
.error  { color: var(--faded-red, #b91c1c); }

.meta {
  font-size: 11px;
  color: var(--muted);
  margin-bottom: 10px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  font-weight: 700;
}

.list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 12px;
  padding: 12px 14px;
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 6px;
}

.row-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}

.row-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
}

.row-type {
  font-size: 10px;
  font-family: monospace;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.row-usage {
  font-size: 11px;
  color: var(--muted);
  padding: 1px 6px;
  background: var(--paper);
  border-radius: 8px;
}
.row-usage.usage-zero { color: #b45309; background: #fef3c7; }

.row-license {
  font-size: 10px;
  font-family: monospace;
  padding: 1px 6px;
  border-radius: 8px;
  border: 1px solid transparent;
}
.row-license.license-cc        { color: #065f46; background: #d1fae5; border-color: #a7f3d0; }
.row-license.license-copyright { color: #9a3412; background: #ffedd5; border-color: #fed7aa; }
.row-license.license-unknown   { color: var(--muted); background: var(--paper); border-color: var(--rule); }
.row-license.license-other     { color: #92400e; background: #fef3c7; border-color: #fcd34d; }

.row-attr { font-size: 11px; color: var(--muted); font-style: italic; }

.row-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 4px;
  font-size: 12px;
  color: var(--muted);
}

.row-author { }
.row-url {
  color: var(--focus);
  text-decoration: underline;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 360px;
}

.row-actions {
  display: flex;
  gap: 6px;
  align-self: flex-start;
}

.btn-ghost,
.btn-delete {
  padding: 6px 10px;
  font-size: 12px;
  font-weight: 600;
  border-radius: 4px;
  cursor: pointer;
  border: 1px solid var(--rule);
  background: transparent;
  color: var(--ink);
  font-family: inherit;
}
.btn-ghost:hover  { border-color: var(--focus); color: var(--focus); }

.btn-delete { color: #b91c1c; }
.btn-delete:hover:not(:disabled) { background: #fef2f2; border-color: #fecaca; }
.btn-delete:disabled { opacity: 0.4; cursor: not-allowed; }

.row-edit { grid-column: 1 / -1; }

.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 16px;
}

.pager-btn {
  padding: 6px 12px;
  font-size: 12px;
  font-weight: 600;
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  cursor: pointer;
  color: var(--ink);
}
.pager-btn:hover:not(:disabled) { border-color: var(--focus); }
.pager-btn:disabled { opacity: 0.4; cursor: not-allowed; }

.pager-range {
  font-size: 11px;
  color: var(--muted);
  font-family: monospace;
}
</style>
