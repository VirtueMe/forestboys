/**
 * The bearer token of a direct login (username and password), kept in localStorage. Apart from `useAuth` and free of
 * Vue and the DOM, so the code that only reads (`readQuery`, also type-checked for the server) can send it too: a
 * direct login is a token and no cookie, so a request without it is read as a visitor's.
 */

const TOKEN_KEY = 'milorg_access_token'

interface Store { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }
const store = (): Store | null => (globalThis as { localStorage?: Store }).localStorage ?? null

let current: string | null = store()?.getItem(TOKEN_KEY) ?? null

export const getToken = (): string | null => current

export function storeToken(next: string | null): void {
  current = next
  const s = store()
  if (!s) return
  if (next) s.setItem(TOKEN_KEY, next)
  else      s.removeItem(TOKEN_KEY)
}

/** `Authorization` for a request, or nothing for a visitor. */
export function bearerHeader(): Record<string, string> {
  return current ? { Authorization: `Bearer ${current}` } : {}
}
