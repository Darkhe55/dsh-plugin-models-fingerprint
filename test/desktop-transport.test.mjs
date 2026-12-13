import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'

const read = async (relative) => (await fs.readFile(new URL('../' + relative, import.meta.url), 'utf8')).replace(/\r\n/g, '\n')

async function loadTransport({ injected = '', streamBaseUrl = '', fetchImpl }) {
  const source = await read('client/transport.js')
  const sandbox = {
    __dshModelFingerprintApiBase: injected,
    __DSH_TRANSPORT__: streamBaseUrl ? { streamBaseUrl } : undefined,
  }
  return new Function('window', 'fetch', source + '\nreturn { apiBase, apiUrl, mfFetch }')(sandbox, fetchImpl)
}

test('page URLs stay relative so they traverse the app-origin forwarder', async () => {
  const calls = []
  const transport = await loadTransport({
    injected: 'http://127.0.0.1:59899',
    streamBaseUrl: 'http://127.0.0.1:59899',
    fetchImpl: async (url) => { calls.push(url); return { status: 200, ok: true } },
  })
  // DSH 0.3 Desktop: an absolute loopback URL from dsh-app://app is
  // cross-site and the Connection source check answers 403 "forbidden".
  assert.equal(transport.apiUrl('/model-fingerprint?embed=1'), '/model-fingerprint?embed=1')
  assert.equal(transport.apiUrl('/x'), '/x')
  assert.equal(transport.apiBase(), '')
  await transport.mfFetch('/model-fingerprint/api/status')
  assert.deepEqual(calls, ['/model-fingerprint/api/status'])
  assert.equal(transport.apiBase(), '')
})

test('a legacy shell without origin forwarding retries the absolute base once', async () => {
  const calls = []
  const transport = await loadTransport({
    injected: 'http://127.0.0.1:59899',
    fetchImpl: async (url) => {
      calls.push(url)
      if (url.startsWith('http://')) return { status: 200, ok: true }
      return { status: 404, ok: false }
    },
  })
  const response = await transport.mfFetch('/api/status')
  assert.equal(response.status, 200)
  assert.deepEqual(calls, ['/api/status', 'http://127.0.0.1:59899/api/status'])
  assert.equal(transport.apiBase(), 'http://127.0.0.1:59899')
  await transport.mfFetch('/api/status')
  assert.deepEqual(calls.slice(2), ['http://127.0.0.1:59899/api/status'])
})

test('a refused carrier answer never escalates to the absolute cross-site URL', async () => {
  for (const status of [401, 403, 503]) {
    const calls = []
    const transport = await loadTransport({
      injected: 'http://127.0.0.1:59899',
      fetchImpl: async (url) => { calls.push(url); return { status, ok: false } },
    })
    const response = await transport.mfFetch('/api/status')
    assert.equal(response.status, status)
    assert.deepEqual(calls, ['/api/status'])
    assert.equal(transport.apiBase(), '')
  }
})

test('a network error does not escalate either', async () => {
  const calls = []
  const transport = await loadTransport({
    injected: 'http://127.0.0.1:59899',
    fetchImpl: async (url) => { calls.push(url); throw new Error('offline') },
  })
  await assert.rejects(transport.mfFetch('/api/status'), /offline/)
  assert.deepEqual(calls, ['/api/status'])
})

test('the panel iframe uses a fixed relative URL', async () => {
  const overlay = await read('client/overlay.js')
  assert.match(overlay, /src: '\/model-fingerprint\?embed=1&tab=turns'/)
  assert.doesNotMatch(overlay, /apiUrl\(/)
})

test('protected routes declare required admission', async () => {
  const index = await read('index.js')
  assert.match(index, /kind: 'exact',\n      path: ROUTE \+ pathName,\n      \/\/ Protected page and data routes[\s\S]*?auth: 'required',/)
})

test('rail and command calls use mfFetch', async () => {
  const rail = await read('client/rail.js')
  const apply = await read('client/apply.js')
  assert.doesNotMatch(rail, /fetch\(apiUrl\(/)
  assert.doesNotMatch(apply, /fetch\(apiUrl\(/)
  assert.match(rail, /mfFetch\('\/model-fingerprint\/api\/turn-window/)
  assert.match(rail, /mfFetch\('\/model-fingerprint\/api\/session-view/)
  assert.match(apply, /mfFetch\('\/model-fingerprint\/api\/client-command'/)
  assert.match(apply, /mfFetch\('\/model-fingerprint\/api\/client-debug'/)
})

test('the injected widget is same-origin and uses the shared fallback', async () => {
  const index = await read('index.js')
  assert.match(index, /const widgetSource = '\/model-fingerprint\/widget\.js'/)
  const widget = await read('public/widget.js')
  assert.match(widget, /function apiUrl\(path\) \{ return path \}/)
  assert.match(widget, /function mfFetch\(path, init\)/)
  assert.match(widget, /var API_PATH = '\/model-fingerprint\/api\/status\?limit=20'/)
  assert.match(widget, /mfFetch\(API_PATH/)
  assert.match(widget, /mfFetch\('\/model-fingerprint\/api\/session/)
})
