import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BundleEventsDO } from './index'

const MINUTE = 60 * 1000

async function subscribe(room: BundleEventsDO) {
  const res = await room.fetch(new Request('https://bundle-events/subscribe'))
  const reader = (res.body as ReadableStream<Uint8Array>).getReader()
  const read = async (): Promise<string | null> => {
    const { done, value } = await reader.read()
    return done ? null : new TextDecoder().decode(value)
  }
  expect(await read()).toBe(': connected\n\n')
  return { read, cancel: () => reader.cancel() }
}

async function subscribersAfterBroadcast(room: BundleEventsDO): Promise<number> {
  const res = await room.fetch(new Request('https://bundle-events/broadcast', { method: 'POST', body: '{}' }))
  const body: { subscribers: number } = await res.json()
  return body.subscribers
}

describe('BundleEventsDO', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('closes a stream after ten minutes and tells the client to wait an hour', async () => {
    const room = new BundleEventsDO()
    const stream = await subscribe(room)

    await vi.advanceTimersByTimeAsync(10 * MINUTE - 1)
    expect(await subscribersAfterBroadcast(room)).toBe(1)
    expect(await stream.read()).toBe('data: {}\n\n')

    await vi.advanceTimersByTimeAsync(1)
    expect(await stream.read()).toBe('retry: 3600000\n\n')
    expect(await stream.read()).toBeNull()
    expect(await subscribersAfterBroadcast(room)).toBe(0)
  })

  it('drops the timer when the client leaves first', async () => {
    const room = new BundleEventsDO()
    const stream = await subscribe(room)

    await stream.cancel()

    expect(vi.getTimerCount()).toBe(0)
    expect(await subscribersAfterBroadcast(room)).toBe(0)
  })
})
