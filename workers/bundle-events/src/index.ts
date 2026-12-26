/**
 * milorg-bundle-events — sibling Worker hosting the BundleEventsDO
 * durable object. Pages can't host DO classes itself (per CF docs), so
 * this Worker is the home for the class. The Pages project binds to it
 * via `script_name = "milorg-bundle-events"`.
 *
 * The Worker also exposes a thin fetch handler so it can be invoked
 * directly during local dev (`wrangler dev` in this directory). In
 * production Pages calls the DO's stub directly via the binding, so
 * the default fetch handler isn't strictly required — kept here as a
 * health check.
 */

// An open stream keeps the object awake, and that is billed by the second, so the object closes each one itself: a tab
// running old JavaScript has no cap of its own (#245). The same length as STREAM_MAX_MS in
// src/composables/useEntityBundles.ts.
const STREAM_MAX_MS = 10 * 60 * 1000
// Sent just before the close. EventSource reconnects by itself after a few seconds; this makes it wait instead.
const RECONNECT_MS  = 60 * 60 * 1000

export class BundleEventsDO {
  private subscribers = new Set<ReadableStreamDefaultController<Uint8Array>>()
  private encoder     = new TextEncoder()

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (request.method === 'POST' && url.pathname === '/broadcast') {
      const text  = await request.text()
      const chunk = this.encoder.encode(`data: ${text}\n\n`)
      const dead: ReadableStreamDefaultController<Uint8Array>[] = []
      for (const c of this.subscribers) {
        try { c.enqueue(chunk) } catch { dead.push(c) }
      }
      for (const c of dead) this.subscribers.delete(c)
      return new Response(JSON.stringify({ ok: true, subscribers: this.subscribers.size }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }

    if (request.method === 'GET' && url.pathname === '/subscribe') {
      const subscribers = this.subscribers
      const encoder     = this.encoder
      let self: ReadableStreamDefaultController<Uint8Array>
      let cap:  ReturnType<typeof setTimeout>
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          self = controller
          subscribers.add(controller)
          controller.enqueue(encoder.encode(': connected\n\n'))
          cap = setTimeout(() => {
            subscribers.delete(controller)
            try {
              controller.enqueue(encoder.encode(`retry: ${RECONNECT_MS}\n\n`))
              controller.close()
            } catch { /* already dead: nothing to close */ }
          }, STREAM_MAX_MS)
        },
        // the client closed: forget it now, not at the next broadcast
        cancel() {
          clearTimeout(cap)
          subscribers.delete(self)
        },
      })
      return new Response(stream, {
        headers: {
          'Content-Type':  'text/event-stream',
          'Cache-Control': 'no-cache',
          'Connection':    'keep-alive',
        },
      })
    }

    return new Response('Not found', { status: 404 })
  }
}

export default {
  fetch(): Response {
    return new Response('milorg-bundle-events Worker — Durable Object only, see /api/proposals/events', { status: 200 })
  },
}
