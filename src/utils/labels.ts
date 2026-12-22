/** Norwegian names of the node kinds and source types, for what a reader sees. */

export const KIND_LABELS: Record<string, string> = {
  Person: 'Person', Unit: 'Avdeling', Organization: 'Organisasjon',
  Station: 'Stasjon', Transport: 'Fremkomstmiddel',
  Operation: 'Operasjon', Incident: 'Hendelse', Location: 'Sted',
  Outline: 'Informasjon', EquipmentType: 'Utstyr', Article: 'Artikkel', Source: 'Kilde',
}

export const SOURCE_TYPE_LABELS: Record<string, string> = {
  book:         'Bok',
  website:      'Nettside',
  registry:     'Register',
  encyclopedia: 'Leksikon',
  reference:    'Oppslagsverk',
  newspaper:    'Avis',
  map:          'Kart',
  archive:      'Arkiv',
  video:        'Video',
  academic:     'Akademisk',
  report:       'Rapport',
  editorial:    'Redaksjonell vurdering',
  photograph:   'Fotografi',
}

export const sourceTypeLabel = (type: string): string => SOURCE_TYPE_LABELS[type] ?? type
