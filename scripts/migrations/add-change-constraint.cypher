// A Change (the log of an entity write, #198) is unique by id, and listed by time and by entity.
// Idempotent. Run in Aura Browser (production) or `cypher-shell` (local) before the first report that reads the log.
// Nothing to back up: it creates a constraint and two indexes and writes no data.
// Undo: DROP CONSTRAINT change_id; DROP INDEX change_at; DROP INDEX change_entity.

CREATE CONSTRAINT change_id IF NOT EXISTS FOR (c:Change) REQUIRE c.id IS UNIQUE;
CREATE INDEX change_at IF NOT EXISTS FOR (c:Change) ON (c.at);
CREATE INDEX change_entity IF NOT EXISTS FOR (c:Change) ON (c.entityId);

SHOW CONSTRAINTS YIELD name WHERE name = 'change_id' RETURN name;
