/** Which entities of a bundle must be accepted before another (#472): one rule for both endpoints and the button. */

interface Op { op: string; from?: string; to?: string; edges?: { to: string }[] }

/** The refs these ops need to be there first: every end of an added link, and the target of a removed one. */
export function refsNeededFirst(ops: readonly Op[]): Set<string> {
  const refs = new Set<string>()
  for (const op of ops) {
    if (op.op === 'add-edge') refs.add(op.from!).add(op.to!)
    else if (op.op === 'remove-edge') refs.add(op.to!)
    else if (op.op === 'create-entity') for (const e of op.edges ?? []) refs.add(e.to)
  }
  return refs
}
