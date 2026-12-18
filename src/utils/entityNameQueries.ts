/** The server holds one name query per kind (`entityname.<what>`); the label never goes to it. */
export const ENTITY_NAME_QUERIES: Record<string, string> = {
  Person: 'person', Unit: 'unit', Organization: 'organization', Station: 'station', Transport: 'transport',
  Operation: 'operation', Incident: 'incident', Location: 'location', Outline: 'outline',
  EquipmentType: 'equipment', Article: 'article', Source: 'source',
}
