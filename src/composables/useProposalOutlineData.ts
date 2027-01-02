/**
 * Controller-view preview wrapper for Outline. Mirrors useProposalPersonData.
 *
 * Outline is mostly a `obsolete-outline` op carrier in proposal bundles
 * (no create-entity, no modify-block). The preview just shows the live
 * outline body so Jan can see what's being archived.
 */
import { ref, computed } from 'vue'
import { useOutlineData } from './useOutlineData.ts'
import { useProposalBundle, type EntityStatus, type EntityPayload } from './useProposalBundle.ts'
import { applyModifyBlockOps, computeExpectedShas, synthesizeSectionsFromModifyOps } from './proposalMerge.ts'

interface ProposalSidecar {
  bundleId: string
  entityId: string
  status:   EntityStatus
  payload:  EntityPayload | null
  loading:  boolean
  error:    string | null
}

export function useProposalOutlineData(bundleId: string, entityId: string) {
  const live   = useOutlineData({ working: false })
  const bundle = useProposalBundle(bundleId)

  const _proposal = ref<ProposalSidecar>({
    bundleId, entityId, status: 'pending', payload: null, loading: true, error: null,
  })

  const slug = computed(() => {
    const m = entityId.match(/^Outline:([a-z0-9-]+)$/)
    return m ? m[1] : null
  })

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

      if (!slug.value) throw new Error(`useProposalOutlineData: ${entityId} is not an Outline id`)

      const createOp = payload.ops.find((o) => o.op === 'create-entity')
      if (createOp && createOp.op === 'create-entity') {
        const props = createOp.props as Partial<{ canonicalName: string; sanityRev: string | null }>
        live.outline.value = {
          slug:          createOp.slug,
          canonicalName: props.canonicalName ?? createOp.slug,
          sanityRev:     props.sanityRev    ?? null,
        }
        live.savedSections.value = synthesizeSectionsFromModifyOps(payload)
      } else {
        const failed = await live.loadOutline(slug.value)
        if (failed.length) throw new Error(`Dette kunne ikke lastes: ${failed.join(', ')}`)
        applyModifyBlockOps(payload, live.savedSections.value)
      }
    } catch (e) {
      _proposal.value.error = (e as Error).message
    } finally {
      _proposal.value.loading = false
    }
    return []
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
    live.resetOutline()
    _proposal.value.payload = null
    _proposal.value.error   = null
    _proposal.value.status  = 'pending'
  }

  return {
    ...live,
    loadOutline: loadPreview,
    resetOutline: reset,
    _proposal,
    accept,
    deny,
  }
}
