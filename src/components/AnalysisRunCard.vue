<template>
  <header class="row-head">
    <span class="run-status" :class="`run-status--${run.status}`">{{ runStatusLabel(run.status) }}</span>
    <slot />
    <time :datetime="run.startedAt">{{ when(run.startedAt) }}</time>
  </header>
  <p v-if="run.reason" class="reason">{{ run.reason }}</p>
  <footer class="row-foot">
    <span>{{ run.model }}</span>
    <span>{{ seconds }} s</span>
    <span v-if="run.inputTokens !== null">{{ count(run.inputTokens) }} tokens inn, {{ count(run.outputTokens ?? 0) }} ut</span>
    <span v-if="run.costUsd !== null">listepris {{ usd(run.costUsd) }}</span>
    <a v-if="run.actionsRunUrl?.startsWith('https://github.com/')" :href="run.actionsRunUrl" target="_blank" rel="noopener">GitHub-kjøringen</a>
  </footer>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { runStatusLabel, type RunSummary } from '@/utils/analysisRun.ts'

const props = defineProps<{ run: RunSummary }>()

const seconds = computed(() => Math.round((Date.parse(props.run.finishedAt) - Date.parse(props.run.startedAt)) / 1000))
const when    = (iso: string) => new Date(iso).toLocaleString('nb-NO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Oslo' })
const count   = (n: number) => n.toLocaleString('nb-NO')
const usd     = (n: number) => n.toLocaleString('nb-NO', { style: 'currency', currency: 'USD' })
</script>

<style scoped>
.row-head { display: flex; align-items: baseline; gap: var(--space-md); flex-wrap: wrap; overflow-wrap: anywhere; }
a { color: var(--focus); }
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
