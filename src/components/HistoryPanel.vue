<template>
  <section class="history">
    <h2 class="history-heading">Historikk</h2>
    <p v-if="error" class="history-error" role="alert">{{ error }}</p>
    <p v-if="!revisions" class="history-note" role="status">{{ error ? '' : 'Laster…' }}</p>
    <p v-else-if="!revisions.length" class="history-note">Ingen versjoner ennå. Historikken begynner ved neste publisering.</p>

    <ol v-else class="history-list">
      <li v-for="(r, i) in revisions" :key="r.at" class="history-item" data-testid="revision">
        <button type="button" class="history-row" :aria-expanded="open?.at === r.at" @click="toggle(r.at)">
          <span class="history-when">{{ when(r.at) }}</span>
          <span class="history-who">{{ r.actor }}</span>
          <span v-if="r.state === 'draft'" class="history-badge">Avpublisert</span>
          <span v-if="r.channel === 'restore'" class="history-badge">Gjenopprettet</span>
          <span v-if="r.channel === 'bundle'" class="history-badge">Forslag</span>
          <span class="history-summary">{{ r.summary }}</span>
        </button>

        <div v-if="open?.at === r.at" class="history-body">
          <p v-if="!detail" class="history-note" role="status">Laster…</p>
          <template v-else>
            <RouterLink v-if="r.bundleId" :to="`/admin/proposals/${encodeURIComponent(r.bundleId)}`" class="history-link">Se forslaget</RouterLink>
            <div class="history-choices" role="group" aria-label="Vis">
              <button type="button" class="history-choice" :aria-pressed="view === 'current'" @click="view = 'current'">Mot nåværende</button>
              <button v-if="i + 1 < revisions.length" type="button" class="history-choice" :aria-pressed="view === 'previous'" @click="showPrevious(i)">Mot forrige</button>
              <button type="button" class="history-choice" :aria-pressed="view === 'page'" @click="view = 'page'">Siden slik den var</button>
            </div>

            <div v-if="view === 'page'" class="history-page">
              <dl class="history-props">
                <template v-for="(value, key) in detail.revision.props" :key="key">
                  <dt>{{ label(String(key)) }}</dt><dd>{{ show(value) }}</dd>
                </template>
              </dl>
              <!-- eslint-disable vue/no-v-html -->
              <div v-for="s in detail.revision.sections" :key="s.order" class="portable-text" v-html="html(s.content)"></div>
              <!-- eslint-enable vue/no-v-html -->
            </div>

            <p v-else-if="!compared" class="history-note" role="status">Laster…</p>
            <div v-else class="history-diff">
              <p class="history-note">{{ view === 'current' ? 'Fra denne versjonen til slik siden er nå.' : 'Fra versjonen før til denne.' }}</p>
              <p v-if="!compared.fields.length && !compared.texts.length" class="history-note">Ingen forskjell i innholdet.</p>
              <dl v-if="compared.fields.length" class="history-props">
                <template v-for="f in compared.fields" :key="f.key">
                  <dt>{{ f.label }}</dt><dd><del>{{ f.before }}</del> → <ins>{{ f.after }}</ins></dd>
                </template>
              </dl>
              <div v-for="t in compared.texts" :key="t.title" class="history-text">
                <h3 class="history-sub">{{ t.title }}</h3>
                <p><template v-for="(p, n) in t.parts" :key="n"><ins v-if="p.kind === 'added'">{{ p.text }}</ins><del v-else-if="p.kind === 'removed'">{{ p.text }}</del><template v-else>{{ p.text }}</template></template></p>
              </div>
            </div>

            <button v-if="restorable" type="button" class="history-restore" :disabled="restoring" @click="restore">
              {{ restoring ? 'Gjenoppretter…' : 'Gjenopprett denne versjonen' }}
            </button>
          </template>
        </div>
      </li>
    </ol>
  </section>
</template>

<script setup lang="ts">
/**
 * The «Historikk» tab of a page (#520): its published versions, each compared with the current one or the one before,
 * shown as the page was, and restored. A restore is published at once (functions/_lib/revision-restore.ts).
 */
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { authFetch } from '@/composables/useAuth.ts'
import { useSaveRegistry } from '@/composables/useSaveRegistry.ts'
import { blocksToHtml, blocksToText } from '@/utils/portableText.ts'
import { wordDiff } from '@/utils/wordDiff.ts'
import { FIELD_LABELS } from '@/utils/fieldLabels.ts'
import type { Revision, RevisionContent, RevisionSummary } from '@/utils/revisions.ts'
import type { WorkingKind } from '@/utils/workingCopy.ts'

const props = defineProps<{ kind: WorkingKind; slug: string }>()
const emit = defineEmits<{ restored: [] }>()

interface Detail { revision: Revision; current: RevisionContent; waiting: string[] }

const registry  = useSaveRegistry()
const revisions = ref<RevisionSummary[] | null>(null)
const open      = ref<{ at: string } | null>(null)
const detail    = ref<Detail | null>(null)
const previous  = ref<Revision | null>(null)
const view      = ref<'current' | 'previous' | 'page'>('current')
const restoring = ref(false)
const error     = ref('')

const base = () => `/api/admin/${props.kind}/${encodeURIComponent(props.slug)}/history`

async function get<T>(url: string): Promise<T> {
  const res = await authFetch(url)
  const body = await res.json().catch(() => ({})) as T & { error?: string }
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
  return body
}

async function load() {
  revisions.value = null
  open.value = null
  error.value = ''
  const asked = base()
  try {
    const out = await get<{ revisions: RevisionSummary[] }>(asked)
    if (asked === base()) revisions.value = out.revisions
  } catch (e) {
    if (asked === base()) error.value = `Kunne ikke hente historikken: ${(e as Error).message}`
  }
}
watch(() => [props.kind, props.slug], load, { immediate: true })

async function toggle(at: string) {
  error.value = ''
  detail.value = previous.value = null
  view.value = 'current'
  if (open.value?.at === at) { open.value = null; return }
  open.value = { at }
  try {
    const out = await get<Detail>(`${base()}/${encodeURIComponent(at)}`)
    if (open.value?.at === at) detail.value = out
  } catch (e) {
    if (open.value?.at === at) { open.value = null; error.value = (e as Error).message }
  }
}

async function showPrevious(i: number) {
  view.value = 'previous'
  previous.value = null
  const at = open.value?.at
  try {
    const out = await get<Detail>(`${base()}/${encodeURIComponent(revisions.value![i + 1].at)}`)
    if (open.value?.at === at) previous.value = out.revision
  } catch (e) {
    error.value = (e as Error).message
  }
}

const label = (key: string) => FIELD_LABELS[key] ?? key
const show = (v: unknown): string => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)
  ? 'tomt'
  : Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v : JSON.stringify(v)
const when = (at: string) => new Date(at).toLocaleString('nb-NO', { dateStyle: 'medium', timeStyle: 'short' })

function blocks(content: string): unknown[] {
  try { return JSON.parse(content) as unknown[] } catch { return [] }
}
const html = (content: string) => blocksToHtml(blocks(content))

function compare(from: RevisionContent, to: RevisionContent) {
  const fields = [...new Set([...Object.keys(from.props), ...Object.keys(to.props)])]
    .filter(key => JSON.stringify(from.props[key] ?? null) !== JSON.stringify(to.props[key] ?? null))
    .map(key => ({ key, label: label(key), before: show(from.props[key]), after: show(to.props[key]) }))
  const names = (c: RevisionContent) => c.names.map(n => String(n.value)).join(', ')
  if (names(from) !== names(to)) fields.push({ key: 'names', label: 'Andre navn', before: show(names(from)), after: show(names(to)) })

  const text = (c: RevisionContent, order: number) => blocksToText(blocks(c.sections.find(s => s.order === order)?.content ?? '[]'))
  const orders = [...new Set([...from.sections, ...to.sections].map(s => s.order))].sort((a, b) => a - b)
  const texts = orders
    .map(order => ({ title: orders.length > 1 ? `Beskrivelse, del ${order}` : 'Beskrivelse', parts: wordDiff(text(from, order), text(to, order)) }))
    .filter(t => t.parts.some(p => p.kind !== 'same'))
  return { fields, texts }
}

const compared = computed(() => {
  if (!detail.value) return null
  if (view.value === 'current') return compare(detail.value.revision, detail.value.current)
  return previous.value ? compare(previous.value, detail.value.revision) : null
})

// Only a published version that differs from the page as it is.
const restorable = computed(() => {
  if (!detail.value || detail.value.revision.state !== 'published') return false
  const { revision, current } = detail.value
  return JSON.stringify([revision.props, revision.sections, revision.names]) !== JSON.stringify([current.props, current.sections, current.names])
})

async function restore() {
  if (!detail.value) return
  // Restoring reads the page again, which would drop what is typed and not saved.
  registry?.flushAll()
  if (registry?.dirtyCount.value) {
    error.value = `Lagre eller angre først: ${registry.dirtyLabels.value.join(', ')}.`
    return
  }
  const { revision, waiting } = detail.value
  const dropped = waiting.length ? `\n\nUpubliserte endringer av ${waiting.join(', ')} blir slettet.` : ''
  if (!window.confirm(`Gjenopprette versjonen fra ${when(revision.at)}? Den publiseres med en gang.${dropped}`)) return
  restoring.value = true
  error.value = ''
  try {
    const res = await authFetch(`${base()}/${encodeURIComponent(revision.at)}`, { method: 'POST' })
    const body = await res.json().catch(() => ({})) as { error?: string }
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
    await load()
    emit('restored')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    restoring.value = false
  }
}
</script>

<style scoped>
.history {
  padding: var(--space-lg);
  background: var(--paper-raised);
  border-bottom: 1px solid var(--rule);
  font-family: var(--font-sans);
  font-size: var(--size-body-ui);
  color: var(--ink);
}
.history-heading {
  font-size: var(--size-caps);
  font-weight: 600;
  letter-spacing: var(--tracking-caps);
  text-transform: uppercase;
  color: var(--muted);
  margin: 0 0 var(--space-md);
}
.history-note  { margin: var(--space-sm) 0; color: var(--ink-soft); font-size: var(--size-label); }
.history-error { color: var(--danger); }
.history-list  { list-style: none; margin: 0; padding: 0; }
.history-item  { border-top: 1px solid var(--rule); }
.history-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-xs) var(--space-md);
  width: 100%;
  padding: var(--space-sm) 0;
  text-align: left;
  font: inherit;
  color: inherit;
  background: none;
  border: 0;
  cursor: pointer;
}
.history-when    { font-weight: 600; }
.history-who     { color: var(--ink-soft); }
.history-badge   { font-size: var(--size-label); color: var(--ink-soft); border: 1px solid var(--rule); border-radius: var(--radius-md); padding: 0 var(--space-xs); }
.history-summary { flex-basis: 100%; overflow-wrap: anywhere; }
.history-body    { padding: 0 0 var(--space-md); }
.history-link    { color: var(--focus); font-size: var(--size-label); }
.history-choices { display: flex; flex-wrap: wrap; gap: var(--space-xs); margin: var(--space-sm) 0; }
.history-choice, .history-restore {
  padding: var(--space-xs) var(--space-md);
  font: inherit;
  font-size: var(--size-label);
  color: var(--ink);
  background: var(--paper);
  border: 1px solid var(--rule);
  border-radius: var(--radius-md);
  cursor: pointer;
}
.history-choice[aria-pressed="true"] { border-color: var(--faded-red); }
.history-restore { margin-top: var(--space-md); }
.history-restore:disabled { opacity: 0.5; cursor: default; }
.history-props { display: grid; grid-template-columns: max-content 1fr; gap: var(--space-xs) var(--space-md); margin: 0; }
.history-props dt { color: var(--ink-soft); }
.history-props dd { margin: 0; overflow-wrap: anywhere; }
.history-sub  { font-size: var(--size-label); font-weight: 600; margin: var(--space-md) 0 var(--space-xs); }
.history-text p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--font-serif); }
del { color: var(--danger); }
ins { color: var(--moss); text-decoration: underline; }
</style>
