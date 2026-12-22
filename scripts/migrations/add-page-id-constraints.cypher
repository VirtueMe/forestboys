// A page's permanent id is unique within its label (#545). Idempotent.
// Run in Aura Browser (production) or `cypher-shell` (local) after backfill-page-ids.ts.
// Nothing to back up: it creates constraints and writes no data. Undo: DROP CONSTRAINT page_id_<label>.

CREATE CONSTRAINT page_id_person IF NOT EXISTS FOR (n:Person) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT page_id_unit IF NOT EXISTS FOR (n:Unit) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT page_id_organization IF NOT EXISTS FOR (n:Organization) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT page_id_station IF NOT EXISTS FOR (n:Station) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT page_id_transport IF NOT EXISTS FOR (n:Transport) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT page_id_operation IF NOT EXISTS FOR (n:Operation) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT page_id_incident IF NOT EXISTS FOR (n:Incident) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT page_id_location IF NOT EXISTS FOR (n:Location) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT page_id_equipment_type IF NOT EXISTS FOR (n:EquipmentType) REQUIRE n.id IS UNIQUE;
CREATE CONSTRAINT page_id_outline IF NOT EXISTS FOR (n:Outline) REQUIRE n.id IS UNIQUE;

SHOW CONSTRAINTS YIELD name WHERE name STARTS WITH 'page_id_' RETURN name;
