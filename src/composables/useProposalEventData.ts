/**
 * Proposal-preview wrapper for Operation + Incident. Shape mirrors
 * useProposalPersonData / useProposalUnitData / etc.
 *
 * EventDetail.vue injects its data from EventDataKey, so this composable
 * swaps in for the live `useEventData` the same way Person/Unit do.
 */
import { ref, computed } from 'vue'
import { readQuery } from './useNeo4j.ts'
import { ENTITY_NAME_QUERIES } from '../utils/entityNameQueries.ts'
import { useEventData } from './useEventData.ts'
import { useProposalBundle, type EntityStatus, type EntityPayload } from './useProposalBundle.ts'
import { applyModifyBlockOps, computeExpectedShas, synthesizeSectionsFromModifyOps } from './proposalMerge.ts'
import {
  emptyEventLinks, linkedRefs, mergeEventLinks,
  type EventLinks, type PreviewBundleEntry,
} from './eventPreviewLinks.ts'
import type { RelationEntry } from '@/components/relation/RelationStrategy.ts'
import { parseNodeRef } from '../../functions/_lib/entity-ref.ts'

interface ProposalSidecar {
  bundleId: string
  entityId: string
  status:   EntityStatus
  payload:  EntityPayload | null
  loading:  boolean
  error:    string | null
}

export function useProposalEventData(bundleId: string, entityId: string) {
  const live   = useEventData({ working: false })
  const bundle = useProposalBundle(bundleId)

  const _proposal = ref<ProposalSidecar>({
    bundleId, entityId, status: 'pending', payload: null, loading: true, error: null,
  })

  /** The links as they would be after an accept. Apart from the live relation arrays, which the editors save from. */
  const previewLinks = ref<EventLinks>(emptyEventLinks())

  const idMatch = entityId.match(/^(Operation|Incident):([a-z0-9-]+)$/)
  const slug    = computed(() => idMatch?.[2] ?? null)
  const kind    = idMatch?.[1].toLowerCase() === 'operation' ? 'operation' : 'incident'

  /** Failures are shown as the preview's error, so the page gets no parts to name. */
  async function loadPreview(): Promise<string[]> {
    _proposal.value.loading = true
    _proposal.value.error   = null
    try {
      await bundle.load()
      const ref     = bundle.getEntityRef(entityId)
      const payload = bundle.getEntityPayload(entityId)
      if (!ref || !payload) throw new Error(`Entity ${entityId} not found in bundle ${bundleId}`)
      _proposal.value.status  = ref.status
      _proposal.value.payload = payload

      if (!slug.value) throw new Error(`useProposalEventData: ${entityId} is not an Operation/Incident id`)

      const createOp = payload.ops.find((o) => o.op === 'create-entity')
      if (createOp && createOp.op === 'create-entity') {
        const props = createOp.props as Partial<{ canonicalName: string; codeName: string; title: string; date: string | null }>
        live.event.value = {
          slug:          createOp.slug,
          kind,
          canonicalName: props.codeName ?? props.canonicalName ?? props.title ?? createOp.slug,
          date:          props.date ?? null,
        }
        live.savedSections.value = synthesizeSectionsFromModifyOps(payload)
        await loadLinks(emptyEventLinks())
      } else {
        const failed = await live.loadEvent(slug.value)
        if (failed.length) throw new Error(`Dette kunne ikke lastes: ${failed.join(', ')}`)
        applyModifyBlockOps(payload, live.savedSections.value)
        applyScalarOps(payload)
        await loadLinks(await liveLinks(slug.value))
      }
    } catch (e) {
      _proposal.value.error = (e as Error).message
    } finally {
      _proposal.value.loading = false
    }
    return []
  }

  /** The event's links in the graph: what its page loaded, and the two it does not (district, parent operation). */
  async function liveLinks(eventSlug: string): Promise<EventLinks> {
    const [districts, parents] = await Promise.all([
      readQuery<{ slug: string; name: string }>('admin.eventDistricts', { slug: eventSlug }),
      readQuery<{ slug: string; name: string }>('admin.eventParents', { slug: eventSlug }),
    ])
    const entry = (r: { slug: string; name: string }): RelationEntry =>
      ({ targetSlug: r.slug, targetName: r.name, startDate: null, endDate: null, sections: [], hasDescription: false })
    const place = (p: { slug: string; title: string } | null) => (p ? [entry({ slug: p.slug, name: p.title })] : [])

    return {
      ...emptyEventLinks(),
      parent:       parents.map(entry),
      district:     districts.map(entry),
      // The page reads from/to for both kinds; the `at` slots are an incident's own.
      fromLocation: place(live.locationFrom.value),
      toLocation:   place(live.locationTo.value),
      atLocation:   live.atLocationEntries.value,
      fromStation:  place(live.stationFrom.value),
      toStation:    place(live.stationTo.value),
      atStation:    live.atStationEntries.value,
      transport:    live.transportEntries.value,
      org:          live.orgEntries.value,
      unit:         live.unitEntries.value,
      person:       live.personEntries.value,
      subOperation: live.subOperationEntries.value,
      subIncident:  kind === 'operation' ? live.opIncidentEntries.value : live.subIncidentEntries.value,
    }
  }

  async function loadLinks(current: EventLinks): Promise<void> {
    const entries: PreviewBundleEntry[] = bundle.payloads.value.map((p) => ({
      payload: p, status: bundle.getEntityRef(p.entityId)?.status ?? 'pending',
    }))
    previewLinks.value = mergeEventLinks({
      entityId, bundleId, live: current, entries,
      graphNames: await namesInGraph(linkedRefs(entries, entityId)),
    })
  }

  /**
   * Names of the refs that are in the graph. A failed query fails the preview: leaving it out would show every
   * target as missing.
   */
  async function namesInGraph(refs: string[]): Promise<Map<string, string>> {
    const byKind = new Map<string, string[]>()
    for (const r of refs) {
      const node = parseNodeRef(r)
      if (node) byKind.set(node.kind, [...(byKind.get(node.kind) ?? []), node.key])
    }
    const names = new Map<string, string>()
    await Promise.all([...byKind].map(async ([k, keys]) => {
      const what = ENTITY_NAME_QUERIES[k]
      if (!what) throw new Error(`No name query for the kind «${k}»`)   // a hole in our table, not a page that is missing
      const rows = await readQuery<{ slug: string; name: string | null }>(`entityname.${what}`, { slugs: keys })
      for (const row of rows) names.set(`${k}:${row.slug}`, row.name ?? row.slug)
    }))
    return names
  }

  /** set-props (name, date) and set-kind on the previewed event — enough to see what changes. */
  function applyScalarOps(payload: EntityPayload): void {
    const ev = live.event.value
    if (!ev) return
    for (const op of payload.ops) {
      if (op.op === 'set-props') {
        for (const [prop, { to }] of Object.entries(op.props)) {
          if (prop === 'codeName' || prop === 'title') ev.canonicalName = typeof to === 'string' ? to : ev.canonicalName
          if (prop === 'date') ev.date = typeof to === 'string' ? to : null
        }
      }
      if (op.op === 'set-kind') ev.kind = op.to === 'Incident' ? 'incident' : 'operation'
    }
  }

  async function accept(message: string | null = null) {
    const expectedShas = await computeExpectedShas(_proposal.value.payload, live.savedSections.value)
    const result = await bundle.accept(entityId, expectedShas, message)
    _proposal.value.status = 'accepted'
    return result
  }

  async function deny(reason: string) {
    const result = await bundle.deny(entityId, reason)
    _proposal.value.status = 'denied'
    return result
  }

  function reset() {
    live.resetEvent()
    previewLinks.value      = emptyEventLinks()
    _proposal.value.payload = null
    _proposal.value.error   = null
    _proposal.value.status  = 'pending'
  }

  return {
    ...live,
    loadEvent:  loadPreview,
    resetEvent: reset,
    _proposal,
    previewLinks,
    accept,
    deny,
  }
}
