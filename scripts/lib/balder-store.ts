/**
 * Where the answers about Balder passengers are kept (#470): the private PROPOSALS bucket, so every machine reads the
 * same ones and none of it is in the repository. `--matches=<file>` keeps them in a local file instead, for a trial.
 *
 * R2 is reached over its S3 API with BALDER_R2_TOKEN (.env; Object Read & Write on the bucket), else
 * R2_CLOUDFLARE_API_TOKEN, which for `pull:bundles` only has to read: the access key id is the token's id and the
 * secret the SHA-256 of the token, as Cloudflare defines it. A write is conditional on the version read, so two
 * machines cannot overwrite each other's answers.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import * as dotenv from 'dotenv'
import type { ManifestStore } from '../../functions/_lib/image-manifest.ts'
import { S3Bucket } from './s3-bucket.ts'

export const MATCHES_BUCKET = 'milorg-proposals'
/** Outside `proposals/`, which is all the application reads. */
export const MATCHES_KEY = 'imports/balder/matches.json'

export interface MatchStore extends ManifestStore { where: string }

function fileStore(path: string): MatchStore {
  const file = resolve(path)
  const sha = (text: string) => createHash('sha256').update(text).digest('hex')
  const current = () => {
    if (!existsSync(file)) return null
    const text = readFileSync(file, 'utf8')
    return { text, etag: sha(text) }
  }
  return {
    where: file,
    read: () => Promise.resolve(current()),
    write: (text, etag) => {
      if ((current()?.etag ?? null) !== etag) return Promise.resolve(null)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, text)
      return Promise.resolve(sha(text))
    },
  }
}

/** A value from the environment, else from the env files: the scripts that load one of them do not load both. */
function setting(name: string): string | undefined {
  if (process.env[name]) return process.env[name]
  for (const file of ['.env', '.env.production']) {
    if (!existsSync(file)) continue
    const value = dotenv.parse(readFileSync(file))[name]
    if (value) return value
  }
  return undefined
}

async function r2Store(): Promise<MatchStore> {
  const name = setting('BALDER_R2_TOKEN') ? 'BALDER_R2_TOKEN' : 'R2_CLOUDFLARE_API_TOKEN'
  const token = setting(name)
  const account = setting('CLOUDFLARE_ACCOUNT_ID') ?? setting('CLOUDFLARE_ID')
  if (!token) throw new Error(`BALDER_R2_TOKEN is not set (.env): a token with Object Read & Write on ${MATCHES_BUCKET}`)
  if (!account) throw new Error('no account id: CLOUDFLARE_ID in .env.production (or CLOUDFLARE_ACCOUNT_ID)')

  // A token made for a user and one made for the account are verified at different addresses.
  let id: string | undefined
  for (const path of ['user', `accounts/${account}`]) {
    const r = await fetch(`https://api.cloudflare.com/client/v4/${path}/tokens/verify`, { headers: { Authorization: `Bearer ${token}` } })
    if (r.ok) { id = ((await r.json()) as { result?: { id?: string } }).result?.id; break }
  }
  if (!id) throw new Error(`Cloudflare does not accept ${name}`)

  const bucket = new S3Bucket({
    accountId: account, accessKeyId: id, bucket: MATCHES_BUCKET,
    secretAccessKey: createHash('sha256').update(token).digest('hex'),
  })
  const store = bucket.manifestStore(MATCHES_KEY)
  const explain = (what: string) => (e: unknown): never => {
    if (e instanceof Error && e.message.endsWith(': 403')) {
      throw new Error(`${name} may not ${what} ${MATCHES_BUCKET}: give it Object Read & Write on that bucket`)
    }
    throw e
  }
  return {
    where: `R2 ${MATCHES_BUCKET}/${MATCHES_KEY}`,
    read: () => store.read().catch(explain('read')),
    write: (text, etag) => store.write(text, etag).catch(explain('write to')),
  }
}

/** The local file when one is named, else the bucket. */
export const matchStore = (file?: string): Promise<MatchStore> => file ? Promise.resolve(fileStore(file)) : r2Store()
