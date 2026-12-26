<template>
  <div v-if="available" class="update" role="status" data-testid="update-notice">
    <span>{{ confirming ? 'Det som ikke er lagret, går tapt.' : 'En ny versjon av siden er klar.' }}</span>
    <div class="update-actions">
      <button v-if="confirming" type="button" class="update-btn" @click="confirming = false">Avbryt</button>
      <!-- It lies over the top of the map's drawer, so it can be put away; the next deploy brings it back. -->
      <button v-else type="button" class="update-btn" @click="available = false">Senere</button>
      <button type="button" class="update-btn is-primary" @click="reload">Last inn på nytt</button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The offer to load the newer version (#595). A signed-in editor is asked once more: only the detail pages have the
 * browser's own warning, and a create form or an admin form does not.
 */
import { ref } from 'vue'
import { currentRole } from '@/composables/useAuth.ts'
import { watchForNewVersion } from '@/utils/newVersion.ts'

const available  = ref(false)
const confirming = ref(false)

if ('serviceWorker' in navigator) watchForNewVersion(navigator.serviceWorker, document, () => { available.value = true })

function reload() {
  const role = currentRole()
  if (!confirming.value && (role === 'admin' || role === 'editor')) { confirming.value = true; return }
  confirming.value = false
  window.location.reload()
}
</script>

<style scoped>
.update {
  /* The map and its drawer are fixed over the whole window: without a layer of its own the bar is under them. */
  position: relative;
  z-index: 100;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  padding: var(--space-sm) var(--space-md);
  background: var(--paper-sunken);
  color: var(--ink);
  border-bottom: 1px solid var(--rule);
  font-family: var(--font-sans);
  font-size: var(--size-label);
}
.update-actions { display: flex; gap: var(--space-sm); }
.update-btn {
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
.update-btn.is-primary { color: var(--paper); background: var(--faded-red); border-color: var(--faded-red); }
</style>
