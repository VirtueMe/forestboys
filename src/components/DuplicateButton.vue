<template>
  <div v-if="slug && slug !== 'new'" class="duplicate">
    <button type="button" class="duplicate-btn" :disabled="busy" data-testid="duplicate-btn" @click="duplicate">
      {{ busy ? 'Dupliserer …' : 'Dupliser' }}
    </button>
    <span v-if="error" class="duplicate-error" role="alert" data-testid="duplicate-error">{{ error }}</span>
  </div>
</template>

<script setup lang="ts">
/**
 * Duplicate an entity (#375): `POST /api/admin/<kind>/<slug>/duplicate` makes a draft with the scalar properties and the
 * description sections, without relations, images or source links, and the page of the copy opens in edit mode so the
 * editor can give it its own name.
 */
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { authFetch } from '@/composables/useAuth.ts'

const props = defineProps<{ kind: string; slug: string }>()
const emit  = defineEmits<{ duplicated: [slug: string] }>()

/** The URL kind → the path prefix of its page. */
const PATHS: Record<string, string> = {
  person: '/person', unit: '/district', organization: '/organization', station: '/station', transport: '/transport',
  event: '/events', location: '/location', equipment: '/equipment', outline: '/outlines',
}

const router = useRouter()
const busy   = ref(false)
const error  = ref('')

async function duplicate() {
  busy.value  = true
  error.value = ''
  try {
    const res = await authFetch(`/api/admin/${props.kind}/${encodeURIComponent(props.slug)}/duplicate`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    '{}',
    })
    const body = await res.json().catch(() => ({})) as { slug?: string; error?: string }
    if (!res.ok || !body.slug) throw new Error(body.error ?? `HTTP ${res.status}`)
    await router.push(`${PATHS[props.kind] ?? `/${props.kind}`}/${encodeURIComponent(body.slug)}`)
    emit('duplicated', body.slug)
  } catch (err) {
    console.error('[DuplicateButton]', err)
    error.value = 'Kunne ikke duplisere. Prøv igjen.'
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.duplicate { display: flex; align-items: center; gap: var(--space-sm); }

.duplicate-btn {
  padding: var(--space-xs) var(--space-md);
  font-family: var(--font-sans);
  font-size: var(--size-caps);
  font-weight: 600;
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  color: var(--ink);
  background: transparent;
  border: 1px solid var(--rule);
  border-radius: var(--radius-sm);
  cursor: pointer;
}
.duplicate-btn:disabled { opacity: 0.5; cursor: default; }

.duplicate-error { color: var(--faded-red); font-family: var(--font-sans); font-size: var(--size-label); }
</style>
