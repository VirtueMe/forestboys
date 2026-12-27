<template>
  <section class="runs-page">
    <header class="page-head">
      <h1>{{ outline }}</h1>
      <p class="muted">
        <template v-if="runs.length">{{ runCountLabel(runs.length) }}. </template>
        <RouterLink :to="`/outlines/${outline}`">Åpne oversikten</RouterLink> · <RouterLink to="/admin/proposals/runs">Til analysene</RouterLink>
      </p>
    </header>

    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="loading" class="muted">Laster…</p>
    <p v-else-if="!runs.length" class="muted">Ingen kjøringer registrert for denne.</p>

    <ul v-else class="run-list">
      <li v-for="r in runs" :key="r.runId" class="run-row">
        <AnalysisRunCard :run="r" />
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import AnalysisRunCard from '@/components/AnalysisRunCard.vue'
import { useAnalysisRuns } from '@/composables/useAnalysisRuns.ts'
import { runCountLabel } from '@/utils/analysisRun.ts'

const route = useRoute()
const outline = computed(() => String(route.params.slug ?? ''))
const { runs, loading, error } = useAnalysisRuns(() => outline.value)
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
</style>
