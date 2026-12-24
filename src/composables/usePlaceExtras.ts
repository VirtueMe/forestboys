/**
 * usePlaceExtras — the description, photos and people of a place opened in the map drawer (#562, #570). The start-up
 * cache holds none of them, so they are read when the place is opened, with the queries its full page uses.
 */
import { ref } from 'vue'
import { readQuery } from './useNeo4j.ts'
import { rowToSection, type SectionRow } from './useLocationData.ts'
import { partsOf, PART } from '@/utils/settled.ts'
import type { Section } from '@/components/SectionsEditor.vue'
import type { IdbGalleryImage } from '@/types/idb.ts'

export type PlaceKind = 'location' | 'station'

export function usePlaceExtras() {
  const sections = ref<Section[]>([])
  const images   = ref<IdbGalleryImage[]>([])
  const people   = ref<{ slug: string; name: string }[]>([])
  const failed   = ref<string[]>([])

  async function load(kind: PlaceKind, slug: string): Promise<void> {
    const [sectionS, galleryS, staysS] = await Promise.allSettled([
      readQuery<SectionRow>(`${kind}.sections`, { slug }),
      readQuery<{ url: string; caption: string | null }>(`${kind}.gallery`, { slug }),
      readQuery<{ targetSlug: string; targetName: string }>(`relation.${kind}Stays`, { slug }),
    ])
    const missing: string[] = []
    const part = partsOf(missing)
    sections.value = part(PART.description, sectionS, []).map(rowToSection)
    const seen = new Set<string>()
    images.value = part(PART.gallery, galleryS, [])
      .filter(r => !seen.has(r.url) && seen.add(r.url))
      .map(r => ({ _key: r.url, url: r.url, caption: r.caption ?? undefined }))
    // One row per stay, and a person can have several at a place.
    const bySlug = new Map(part(PART.people, staysS, []).map(r => [r.targetSlug, r.targetName]))
    people.value = [...bySlug]
      .map(([personSlug, name]) => ({ slug: personSlug, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'nb'))
    failed.value = missing
  }

  return { sections, images, people, failed, load }
}
