/**
 * useEquipmentData — Neo4j data layer for an EquipmentType detail page.
 * Mirror of useLocationData / useStationData.
 *
 * Descriptions: editable sections via HAS_CONTENT; the migrated outline
 * text lives on legacy `(d:Description)-[:ABOUT]->(e)` nodes and renders
 * read-only as "Beskrivelse (arkiv)" (same as Unit) until migrated.
 *
 * Relations:
 *  - (e)-[:PAIRED_WITH]-(:EquipmentType) — Paret med (symmetric)
 *  - (e)-[:REFERENCED_IN]->(:Source)     — Lenker
 */
import { ref } from 'vue'
import { EQUIPMENT_TYPE_LABEL } from '@/utils/equipmentType.ts'
import { readQuery } from './useNeo4j.ts'
import { usePageWorking } from './usePageWorking.ts'
import { layRelations } from '@/utils/layRelations.ts'
import type { WorkingView } from './useWorkingCopy.ts'
import { core, partsOf, PART } from '@/utils/settled.ts'
import { EquipmentPairedStrategy } from '@/components/relation/strategies.ts'
import type { RelationEntry, RelationTarget } from '@/components/relation/RelationStrategy.ts'
import type { Section } from '@/components/SectionsEditor.vue'

export interface EquipmentNode {
  slug:          string
  canonicalName: string
  type:          string | null
  subtype:       string | null
  country:       string | null
  period:        string | null
}

export interface EquipmentLegacyDescription { content: string | null }
export interface EquipmentExternalRef {
  id: string; title: string | null; url: string;
  type: string; domain: string | null; nbBacked: boolean
}

export { EQUIPMENT_TYPE_LABEL }

interface SectionRow {
  order:     number | null
  content:   string | null
  citations: Array<{
    inline:       boolean | null
    sourceId:     string | null
    sourceTitle:  string | null
    sourceUrl:    string | null
    sourceAuthor: string | null
  }>
  sourcedFrom: {
    id:             string
    title:          string | null
    url:            string | null
    authorFreeText: string | null
    license:        string | null
    attribution:    string | null
  } | null
}

function rowToSection(r: SectionRow): Section {
  return {
    order:   r.order ?? 1,
    content: r.content ?? '[]',
    citations: (r.citations ?? [])
      .filter(c => c.sourceId)
      .map(c => ({
        inline: c.inline ?? false,
        source: {
          id:             c.sourceId!,
          title:          c.sourceTitle,
          url:            c.sourceUrl,
          authorFreeText: c.sourceAuthor,
        },
      })),
    sourcedFrom: r.sourcedFrom ? { ...r.sourcedFrom } : null,
  }
}

/** The saved fields, by the name the page has for them. */
const FIELDS = { canonicalName: 'canonicalName', type: 'type', subtype: 'subtype', country: 'country', period: 'period' } as const

/** `working: false` leaves the saved, unpublished edits out: a proposal preview shows the published page. */
export function useEquipmentData(options: { working?: boolean } = {}) {
  const equipment          = ref<EquipmentNode | null>(null)
  const savedSections      = ref<Section[]>([])
  const legacyDescriptions = ref<EquipmentLegacyDescription[]>([])
  const externalRefs       = ref<EquipmentExternalRef[]>([])
  // Shared by the edit pane (RelationListEditor mutates entries in
  // place on save) and the view pane.
  const paired = ref<{ entries: RelationEntry[]; targets: RelationTarget[] }>({ entries: [], targets: [] })

  /** An editor sees the page as it was last saved (#626). */
  function lay(view: WorkingView) {
    if (!equipment.value) return
    const saved = Object.fromEntries(Object.entries(FIELDS)
      .filter(([, prop]) => prop in view.props)
      .map(([field, prop]) => [field, view.props[prop].to ?? (field === 'canonicalName' ? '' : null)]))
    equipment.value = { ...equipment.value, ...saved }
    if (view.sections) savedSections.value = view.sections
    paired.value = { ...paired.value, entries: layRelations(paired.value.entries, 'paired', view.links ?? [], []) }
  }
  const { working, begin, reset } = usePageWorking('equipment', lay, () => !!equipment.value, options.working !== false)

  function resetEquipment() {
    reset()
    equipment.value          = null
    savedSections.value      = []
    legacyDescriptions.value = []
    externalRefs.value       = []
    paired.value             = { entries: [], targets: [] }
  }

  async function loadEquipment(slug: string): Promise<string[]> {
    if (slug === 'new') {
      equipment.value = { slug: '', canonicalName: '', type: null, subtype: null, country: null, period: null }
      paired.value.targets = await EquipmentPairedStrategy.fetchTargets().catch(() => [])
      return []
    }
    const layCopy = begin(slug)
    // The equipment query decides whether the page exists; the rest may fail on their own (src/utils/settled.ts, #514).
    const [rowsS, sectionS, legacyS, refS, pairedES, pairedTS] = await Promise.allSettled([
      readQuery<EquipmentNode>('equipment.bySlug', { slug }),
      readQuery<SectionRow>('equipment.sections', { slug }),
      readQuery<EquipmentLegacyDescription>('equipment.legacyDescriptions', { slug }),
      readQuery<EquipmentExternalRef>('equipment.references', { slug }),
      EquipmentPairedStrategy.fetchEntries(slug),
      EquipmentPairedStrategy.fetchTargets(),
    ])
    const rows = core(rowsS)
    const failed: string[] = []
    const part = partsOf(failed)

    savedSections.value      = part(PART.description, sectionS, []).map(rowToSection)
    legacyDescriptions.value = part(PART.archive, legacyS, [])
    externalRefs.value       = part(PART.links, refS, [])
    paired.value             = { entries: part('paret med', pairedES, []), targets: part('paret med', pairedTS, []).filter(t => t.slug !== slug) }
    equipment.value          = rows[0] ?? null

    await layCopy(failed)

    return failed
  }

  return {
    working,
    equipment,
    savedSections,
    legacyDescriptions,
    externalRefs,
    paired,
    loadEquipment,
    resetEquipment,
  }
}
