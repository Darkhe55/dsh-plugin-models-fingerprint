import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'

const read = async (relative) => (await fs.readFile(new URL('../' + relative, import.meta.url), 'utf8')).replace(/\r\n/g, '\n')

async function loadTransport({ protocol, injected = '', streamBaseUrl = '', fetchImpl }) {
  const source = await read('client/transport.js')
  const sandbox = {
    location: { protocol },
    __dshModelFingerprintApiBase: injected,
    __DSH_TRANSPORT__: streamBaseUrl ? { streamBaseUrl } : undefined,
  }
  return new Function('window', 'fetch', source + '\nreturn { apiBase, apiUrl, mfFetch }')(sandbox, fetchImpl)
}

test('an app-origin page (0.3 Desktop) keeps plugin URLs relative', async () => {
  const calls = []
  const transport = await loadTransport({
    protocol: 'dsh-app:',
    injected: 'http://127.0.0.1:59899',
    streamBaseUrl: 'http://127.0.0.1:59899',
    fetchImpl: async (url) => { calls.push(url); return { status: 200, ok: true } },
  })
  // Absolute Host calls from dsh-app:// carry no cookie; they must not be used.
  assert.equal(transport.apiBase(), '')
  assert.equal(transport.apiUrl('/model-fingerprint/x'), '/model-fingerprint/x')
  await transport.mfFetch('/model-fingerprint/api/turn-window?id=s', { cache: 'no-store' })
  assert.deepEqual(calls, ['/model-fingerprint/api/turn-window?id=s'])
  assert.equal(transport.apiBase(), '')
})

test('an http page keeps the injected absolute base', async () => {
  const calls = []
  const transport = await loadTransport({
    protocol: 'http:',
    injected: 'http://127.0.0.1:59899/',
    fetchImpl: async (url) => { calls.push(url); return { status: 200, ok: true } },
  })
  assert.equal(transport.apiBase(), 'http://127.0.0.1:59899')
  assert.equal(transport.apiUrl('/x'), 'http://127.0.0.1:59899/x')
  await transport.mfFetch('/x')
  assert.deepEqual(calls, ['http://127.0.0.1:59899/x'])
})

test('a refused absolute call falls back to the relative app-origin route', async () => {
  const calls = []
  const transport = await loadTransport({
    protocol: 'http:',
    injected: 'http://127.0.0.1:59899',
    fetchImpl: async (url) => {
      calls.push(url)
      if (url.startsWith('http://')) return { status: 401, ok: false }
      return { status: 200, ok: true }
    },
  })
  const response = await transport.mfFetch('/api/status')
  assert.equal(response.status, 200)
  assert.deepEqual(calls, ['http://127.0.0.1:59899/api/status', '/api/status'])
  // The working mode is remembered for subsequent calls.
  await transport.mfFetch('/api/status')
  assert.deepEqual(calls.slice(2), ['/api/status'])
  assert.equal(transport.apiBase(), '')
})

test('an older shell without app-origin forwarding falls back to absolute', async () => {
  const calls = []
  const transport = await loadTransport({
    protocol: 'dsh-app:',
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
})

test('a network failure falls back to the other mode once', async () => {
  const calls = []
  const transport = await loadTransport({
    protocol: 'dsh-app:',
    injected: 'http://127.0.0.1:59899',
    fetchImpl: async (url) => {
      calls.push(url)
      if (!url.startsWith('http://')) throw new Error('offline')
      return { status: 200, ok: true }
    },
  })
  const response = await transport.mfFetch('/api/status')
  assert.equal(response.status, 200)
  assert.deepEqual(calls, ['/api/status', 'http://127.0.0.1:59899/api/status'])
})

test('rail and command calls use mfFetch, not the raw absolute base', async () => {
  const rail = await read('client/rail.js')
  const apply = await read('client/apply.js')
  assert.doesNotMatch(rail, /fetch\(apiUrl\(/)
  assert.doesNotMatch(apply, /fetch\(apiUrl\(/)
  assert.match(rail, /mfFetch\('\/model-fingerprint\/api\/turn-window/)
  assert.match(rail, /mfFetch\('\/model-fingerprint\/api\/session-view/)
  assert.match(apply, /mfFetch\('\/model-fingerprint\/api\/client-command'/)
  assert.match(apply, /mfFetch\('\/model-fingerprint\/api\/client-debug'/)
})

test('the injected widget is same-origin and scheme-aware', async () => {
  const index = await read('index.js')
  assert.match(index, /const widgetSource = '\/model-fingerprint\/widget\.js'/)
  const widget = await read('public/widget.js')
  assert.match(widget, /function appOrigin\(\)/)
  assert.match(widget, /function mfFetch\(path, init\)/)
  assert.match(widget, /var API_PATH = '\/model-fingerprint\/api\/status\?limit=20'/)
  assert.match(widget, /mfFetch\(API_PATH/)
  assert.match(widget, /mfFetch\('\/model-fingerprint\/api\/session/)
})
