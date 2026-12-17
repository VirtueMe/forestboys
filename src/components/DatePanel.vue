<template>
  <div class="date-panel">
    <!-- Navigation header -->
    <div class="date-nav">
      <button class="nav-btn" :disabled="!prevDate" @click="go(prevDate!)">
        ‹ <span v-if="prevDate">{{ formatShort(prevDate) }}</span>
      </button>
      <span class="date-current">{{ formatDate(date) }}</span>
      <button class="nav-btn nav-btn--right" :disabled="!nextDate" @click="go(nextDate!)">
        <span v-if="nextDate">{{ formatShort(nextDate) }}</span> ›
      </button>
    </div>

    <div v-if="loading" class="loading">Laster…</div>
    <div v-else-if="error" class="error">{{ error }}</div>

    <template v-else>
      <div v-if="!rows.length" class="empty">Ingen aktivitet registrert denne dagen.</div>

      <!-- Group rows -->
      <div
        v-for="row in rows"
        :key="row.slug"
        class="day-row"
        @click="row.slug && emit('select-event-slug', row.slug)"
      >
        <span class="day-badge">{{ KIND_LABELS[row.kind] }}</span>
        <div class="day-content">
          <span class="day-title">{{ row.title }}</span>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { readQuery } from '../composables/useNeo4j.ts'

const props = defineProps<{ date: string }>()
const emit  = defineEmits<{
  'select-event-slug': [slug: string]
  'navigate':          [date: string]
}>()

interface DayRow { slug: string; title: string; kind: 'operation' | 'incident' }

const loading  = ref(false)
const error    = ref<string | null>(null)
const rows     = ref<DayRow[]>([])
const prevDate = ref<string | null>(null)
const nextDate = ref<string | null>(null)

const MONTHS = ['jan','feb','mar','apr','mai','jun','jul','aug','sep','okt','nov','des']

function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return `${d}. ${MONTHS[m - 1]} ${y}`
}
function formatShort(iso: string): string {
  const [, m, d] = iso.split('-').map(Number)
  return `${d}. ${MONTHS[m - 1]}`
}

const KIND_LABELS = { operation: 'Operasjon', incident: 'Hendelse' } as const

function go(d: string) { emit('navigate', d) }

async function load(date: string) {
  loading.value  = true
  error.value    = null
  rows.value     = []
  prevDate.value = null
  nextDate.value = null

  try {
    const [dayRows, prev, next] = await Promise.all([
      readQuery<DayRow>('eventday.byDate', { date }),
      readQuery<{ d: string }>('eventday.prev', { date }),
      readQuery<{ d: string }>('eventday.next', { date }),
    ])

    rows.value     = dayRows
    prevDate.value = prev[0]?.d ?? null
    nextDate.value = next[0]?.d ?? null
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Feil ved lasting av dag'
  } finally {
    loading.value = false
  }
}

watch(() => props.date, d => { void load(d) }, { immediate: true })
</script>

<style scoped>
.date-panel {
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 8px;
  overflow: hidden;
  padding-bottom: 24px;
}

/* ── Navigation ───────────────────────────────────────────────── */
.date-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--rule);
  gap: 8px;
}

.date-current {
  font-size: 14px;
  font-weight: 700;
  color: var(--ink);
  text-align: center;
  flex: 1;
}

.nav-btn {
  font-size: 12px;
  color: var(--focus);
  background: none;
  border: 1px solid var(--rule);
  border-radius: 4px;
  padding: 3px 8px;
  cursor: pointer;
  white-space: nowrap;
  min-width: 64px;
  line-height: 1.4;
}
.nav-btn--right { text-align: right; }
.nav-btn:disabled { opacity: 0.3; cursor: default; }
.nav-btn:not(:disabled):hover {
  border-color: var(--focus);
  background: color-mix(in srgb, var(--focus) 6%, var(--paper-raised));
}

/* ── Rows ─────────────────────────────────────────────────────── */
.loading, .error, .empty {
  padding: 20px;
  font-size: 13px;
  color: var(--muted);
  text-align: center;
}
.error { color: #f07070; }

.day-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 12px;
  border-top: 0.5px solid var(--rule);
  cursor: pointer;
}
.day-row:hover .day-title { text-decoration: underline; }

.day-badge {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  padding: 2px 6px;
  border-radius: 8px;
  background: var(--rule);
  color: var(--muted);
  white-space: nowrap;
  flex-shrink: 0;
  margin-top: 2px;
}

.day-content {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.day-title {
  font-size: 13px;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

</style>
