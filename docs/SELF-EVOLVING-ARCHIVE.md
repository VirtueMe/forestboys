---
status: vision, open questions decided 2026-12-27
audience: developer (Benny), editors (Jan, Rolf), future steward
---

# A self-evolving archive

## Purpose

The archive should not be a finished product that slowly goes stale. It should keep growing as new material arrives,
and it should be able to change its own structure when the material demands it. People stay in control throughout: AI
proposes, editors decide, and every decision is kept with its full history.

## The loop

```
New or changed document
        │
        ▼
  AI analysis (per document)
        │
        ├──► Knowledge proposals ──► Editor approves / rejects ──► Graph updated
        │    (new nodes, new connections)        │
        │                                        └─► Decision + discussion archived
        │
        └──► System proposals ──► Development issue ──► Developer builds ──► Model can represent more
             (new graph types, new relationship kinds,
              anything the current model cannot express)
```

Two kinds of output come from the same analysis:

1. **Knowledge proposals**: what the document says about people, places, organisations, events and how they connect.
   These go to the editors.
2. **System proposals**: what the document says that the current model *cannot* represent. These become development
   issues, so the system evolves in step with the material.

## What is in place (checked against the repository, 2026-10-21)

- **The knowledge graph** (Neo4j). It was not built from one batch extraction of documents. It comes from the Sanity
  import and the daily Sanity sync (`docs/SANITY-SYNC.md`), from package imports (`docs/BUNDLE-FORMAT.md`), from editors
  writing on the entity pages, and from outline absorption: the bot turns an *outline* (a long Sanity text) into a
  bundle of entities. Today the only "document" the analysis understands is an **Outline**.
- **The proposal system is live.** Bundles with one record per entity, accept / deny per entity with a mandatory deny
  reason, comments, an event log, an archive with restore, live updates through the `bundle-events` Durable Object, and
  origin stamps (`originOutline`, `originSha`, `originBundle`) on what a bundle creates (`docs/PROPOSALS.md`).
- **A first analysis path already exists, for outlines only, started by an editor.** `POST /api/proposals/request`
  (Pages Function) creates a `bot-task` GitHub issue; `.github/workflows/bot-task.yml` fetches the outline and its
  referenced entities, renders `scripts/prompts/proposal-bundle.txt`, runs Claude, and posts the bundle to
  `/api/proposals/ingest`. An outline has a derived state (`new`, `bundled`, `absorbed`, `stale`) from a content hash.
- **Not in place, though the docs describe it:** the denied-corpus is written on deny but never read by the bot
  (`SIMILAR_DENIALS_JSON` is an empty placeholder); the `bot-deny-analysis` workflow does not exist; the model id is
  hard-coded in the workflow; a run is not recorded as a record of its own; there is no schedule, no cost limit, and no
  system proposals.
- **The site runs on Cloudflare** (Pages, D1, R2, KV, Durable Object; `docs/CLOUDFLARE.md`).

## What is to be built

### 1. Triggering analysis
- An analysis runs when a document is added or changed.
- Analyses also run on a schedule, to revisit existing material as the model grows.
- Editors can trigger an analysis themselves, for one document or a selection.
- Cloudflare Workers receive the trigger and create a GitHub issue that represents the analysis job.

### 2. Running the analysis
- GitHub Actions pick up the analysis issue and run the AI analysis of the document.
- The analysis has access to the current graph model, so it can tell the difference between "new knowledge that fits"
  and "something the model cannot express".
- Every run records what it was given and what it produced (document reference, model, prompt version, output), so any
  result can be reproduced and audited later.

### 3. Feeding knowledge proposals into the existing proposal system
- Proposals for new nodes and connections from the automated analysis enter the same proposal flow editors already use.
- Each proposal links back to the source document and the analysis run that produced it.
- Rejected proposals are kept, so the same suggestion is not raised again without new evidence.

### 4. Turning system proposals into development work
- When the analysis finds something the model cannot represent, it creates a development issue describing the need,
  with examples from the source documents.
- Similar system proposals across documents are grouped instead of creating duplicates.
- Development issues are reviewed by a person before any work starts. The AI never changes the model on its own.

### 5. Closing the loop
- When the model is extended, affected documents can be re-analysed to pick up knowledge the old model could not hold.

## Principles

- **People decide.** AI proposes knowledge and system changes; editors and developers decide what is accepted.
- **Everything is traceable.** Every proposal links to its source, the run that produced it, and the decision made on it.
- **Reproducible runs.** An analysis can be replayed from what was recorded.
- **Small, removable parts.** Workers, issues and Actions are standard building blocks; any of them can be replaced
  without redesigning the loop.

## Decisions (#351)

All decided by Benny (developer) on 2026-12-27. None of them needed Jan or Rolf.

| Question | Decision |
| --- | --- |
| What is a document? | An **Outline**. Source scans and archive pages come later, and need their own text and content version first. |
| What starts an analysis? | A person, by hand: from the outline page, or a selection in a list (#343). |
| What counts as changed? | A new content hash of the outline's text (`outlineContentSha`). A change to metadata only does not count. Automatic queuing on a change (#341) is **later**, once we know what a run uses of the quota. |
| Schedule | **None** in the first version. #342 is later. |
| Who may start one? | **Admins** only (`docs/ROLES.md`). Editors see the state, not the button. |
| Cost ceiling | **Count runs**, not money or tokens. Defaults: **20 runs per month** and **200 000 characters of input per run**, both site settings an admin can change. |
| Who reviews system proposals? | The developer. Jan or Rolf are asked, in Norwegian with the source quoted, when the need is about history rather than code. |

The bot signs in with a Claude Code OAuth token, a subscription, so a run has no bill in kroner. Tokens are still
recorded per run (#338) where the run reports them. The two default numbers are starting guesses, not measurements.

The questions about change detection (#341) and the schedule (#342) come back when those are picked up: which events
queue a job (saved by an editor, imported by the Sanity sync, created), and how often and over what selection.

## The loop as designed

Not all of this is built; *What is in place* above says what exists.

```
Admin: outline page or selected list
        │
        ▼
  Trigger door (#340): refuses a duplicate, or when the month's runs are spent (#344)
        │
        ▼
  GitHub issue (job) ──► GitHub Action runs Claude with the model snapshot (#339)
        │
        ▼
  Run record in R2 (#338), also for failed and skipped runs
        │
        ├──► Bundle ──► /api/proposals/ingest ──► review: accept / deny (#345, #346)
        │
        └──► System proposals (#347, grouped by #348)
                   │
                   ▼
             Issue: system-proposal + status: needs-triage
                   │  a person adds `approved` (#349)
                   ▼
             Developer builds ──► re-analyse, after a person confirms (#350)
```

### Labels

| Label | Meaning |
| --- | --- |
| `bot-task` | the job issue today; #340 may rename or alias it to `analysis` |
| `outline:<slug>` | the document the job is for |
| `system-proposal` | a need the model cannot express (not created yet) |
| `status: needs-triage` | waiting for a person |
| `approved` | a person has said work may start (not created yet) |

### Secrets and variables

| Name | Where | For |
| --- | --- | --- |
| `GITHUB_TOKEN`, `GITHUB_REPO` | Cloudflare | creating the job issue |
| `BOT_INGEST_SECRET` | Cloudflare and GitHub Actions | the bot's calls to the site |
| `PROPOSAL_INGEST_URL` | GitHub Actions variable | where the bundle is posted |
| `CLAUDE_CODE_OAUTH_TOKEN` | GitHub Actions | running Claude |

The decisions add no Cloudflare binding, cron or variable. `docs/CLOUDFLARE.md` changes when a build issue adds one.
