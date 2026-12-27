<template>
  <section class="runs-page">
    <header class="page-head">
      <h1>Analyser</h1>
      <p class="muted">Siste kjøring av boten for hver oversikt. Kostnaden er Claude Codes listepris, ikke noe abonnementet belastes. <RouterLink to="/admin/proposals">Til forslagene</RouterLink></p>
    </header>

    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="loading" class="muted">Laster…</p>
    <p v-else-if="!runs.length" class="muted">Ingen kjøringer registrert.</p>

    <ul v-else class="run-list">
      <li v-for="g in groups" :key="g.outline" class="run-row">
        <AnalysisRunCard :run="g.latest">
          <RouterLink :to="`/admin/proposals/runs/${g.outline}`">{{ g.outline }}</RouterLink>
        </AnalysisRunCard>
        <p class="run-head"><RouterLink :to="`/admin/proposals/runs/${g.outline}`">{{ runCountLabel(g.count) }}</RouterLink></p>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import AnalysisRunCard from '@/components/AnalysisRunCard.vue'
import { useAnalysisRuns } from '@/composables/useAnalysisRuns.ts'
import { groupRuns, runCountLabel } from '@/utils/analysisRun.ts'

const { runs, loading, error } = useAnalysisRuns()
const groups = computed(() => groupRuns(runs.value))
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
.run-head { margin: var(--space-sm) 0 0; }
</style>
