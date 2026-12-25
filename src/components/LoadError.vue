<template>
  <div class="load-error" role="alert" data-testid="load-error">
    <p class="title">Kunne ikke laste siden.</p>
    <p>Det kan være nettet eller tjenesten. Prøv igjen om litt.</p>
    <p v-if="isEditor && detail" class="detail">{{ detail }}</p>
    <button type="button" class="retry" @click="emit('retry')">Prøv igjen</button>
  </div>
</template>

<script setup lang="ts">
/** A page whose load threw (#514, #530). Never «ikke funnet»: a query that did not answer says nothing about the page. */
import { computed } from 'vue'
import { currentRole } from '@/composables/useAuth.ts'

defineProps<{ /** The text of the error, shown to whoever works on the pages. */ detail?: string | null }>()
const emit = defineEmits<{ retry: [] }>()

const isEditor = computed(() => { const r = currentRole(); return r === 'editor' || r === 'admin' })
</script>

<style scoped>
.load-error {
  padding: var(--space-xl) var(--space-lg);
  text-align: center;
  font-family: var(--font-sans);
  font-size: var(--size-label);
  color: var(--muted);
}
.load-error p { margin: 0 0 var(--space-sm); }
.title { font-weight: 600; color: var(--ink); }
.detail { font-family: var(--font-mono); font-size: var(--size-caps); overflow-wrap: anywhere; }
.retry {
  font: inherit;
  min-height: 32px;
  padding: var(--space-xs) var(--space-md);
  color: var(--ink);
  background: var(--paper-raised);
  border: 1px solid var(--rule);
  border-radius: 4px;
  cursor: pointer;
}
.retry:hover { border-color: var(--focus); color: var(--focus); }
.retry:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
</style>
