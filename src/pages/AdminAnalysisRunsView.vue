<template>
  <section class="runs-page">
    <header class="page-head">
      <h1>Analyser</h1>
      <p class="muted">Hver kjøring av boten, også de som feilet eller ble hoppet over. Kostnaden er Claude Codes listepris, ikke noe abonnementet belastes. <RouterLink to="/admin/proposals">Til forslagene</RouterLink></p>
    </header>

    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="loading" class="muted">Laster…</p>
    <p v-else-if="!runs.length" class="muted">Ingen kjøringer registrert.</p>

    <ul v-else class="run-list">
      <li v-for="r in runs" :key="r.runId" class="run-row">
        <header class="row-head">
          <span class="run-status" :class="`run-status--${r.status}`">{{ runStatusLabel(r.status) }}</span>
          <RouterLink :to="`/outlines/${r.outline}`">{{ r.outline }}</RouterLink>
          <time :datetime="r.startedAt">{{ when(r.startedAt) }}</time>
        </header>
        <p v-if="r.reason" class="reason">{{ r.reason }}</p>
        <footer class="row-foot">
          <span>{{ r.model }}</span>
          <span>{{ seconds(r) }} s</span>
          <span v-if="r.inputTokens !== null">{{ count(r.inputTokens) }} tokens inn, {{ count(r.outputTokens ?? 0) }} ut</span>
          <span v-if="r.costUsd !== null">listepris {{ usd(r.costUsd) }}</span>
          <a v-if="r.actionsRunUrl?.startsWith('https://github.com/')" :href="r.actionsRunUrl" target="_blank" rel="noopener">GitHub-kjøringen</a>
        </footer>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { authFetch } from '@/composables/useAuth.ts'
import { runStatusLabel, type RunSummary } from '@/utils/analysisRun.ts'

const runs    = ref<RunSummary[]>([])
const loading = ref(true)
const error   = ref<string | null>(null)

const when    = (iso: string) => new Date(iso).toLocaleString('nb-NO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Oslo' })
const seconds = (r: RunSummary) => Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000)
const count   = (n: number) => n.toLocaleString('nb-NO')
const usd     = (n: number) => n.toLocaleString('nb-NO', { style: 'currency', currency: 'USD' })

onMounted(async () => {
  try {
    const res = await authFetch('/api/admin/proposals/runs')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    runs.value = (await res.json() as { runs: RunSummary[] }).runs
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
  }
})
</script>

<style scoped>
.runs-page { max-width: 960px; margin: 0 auto; padding: var(--space-md); }
.page-head { margin-bottom: var(--space-lg); }
.page-head h1 { margin: 0 0 var(--space-xs); font-family: var(--font-serif); font-size: var(--size-h1); }
.muted { color: var(--muted); }
.error { color: var(--danger); }
.runs-page a { color: var(--focus); }

.run-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-sm); }
.run-row { background: var(--paper-raised); border: 1px solid var(--rule); border-radius: var(--radius-md); padding: var(--space-md); }
.row-head { display: flex; align-items: baseline; gap: var(--space-md); flex-wrap: wrap; overflow-wrap: anywhere; }
.row-head time { margin-left: auto; color: var(--muted); font-size: 13px; }
.reason { margin: var(--space-xs) 0; color: var(--ink-soft); overflow-wrap: anywhere; }
.row-foot { margin-top: var(--space-xs); color: var(--muted); font-size: 13px; display: flex; gap: var(--space-md); flex-wrap: wrap; }

.run-status {
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  font-size: var(--size-caps);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: var(--tracking-caps);
  border: 1px solid var(--rule);
  background: var(--paper-sunken);
  color: var(--ink-soft);
}
.run-status--failed    { color: var(--danger); border-color: var(--danger); }
.run-status--succeeded { color: var(--moss);   border-color: var(--moss);   }
</style>
