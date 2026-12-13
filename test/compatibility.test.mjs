import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { applySessionEvent, createCursor } from '../lib/core.mjs'

const read = async (relative) => (await fs.readFile(new URL('../' + relative, import.meta.url), 'utf8')).replace(/\r\n/g, '\n')

test('the declared DSH range covers the 0.3 line without opening 0.4', async () => {
  const manifest = JSON.parse(await read('package.json'))
  // DSH matches with includePrerelease: `>=0.2.2-rc.1 <0.3.0` accepts
  // 0.3.0-rc.1 but rejects 0.3.0/0.3.x, so the upper bound must be `<0.4.0-0`.
  assert.equal(manifest.engines.dsh, '>=0.2.2-rc.1 <0.4.0-0')
})

test('client surfaces keep the 0.3 slot and module contract', async () => {
  const apply = await read('client/apply.js')
  for (const slot of ['shell.overlay', 'conversation.chat.turnTail', 'conversation.composer.dock']) {
    assert.ok(apply.includes('ctx.slots.inject(\'' + slot + '\''), 'missing slot injection ' + slot)
    assert.ok(apply.includes("name: '" + slot + "'"), 'missing slot registration ' + slot)
  }
  const bundle = await read('client.js')
  assert.ok(bundle.includes('window.__ModuleLoader__.load({'))
  assert.ok(bundle.includes("id: 'dsh-plugin-model-fingerprint'"))
})

test('the rail relies on DOM attributes that 0.3 still exposes', async () => {
  const files = ['client/visible-turn-adapter.js', 'client/state.js', 'client/rail.js']
    .map(async (file) => read(file))
  const sources = (await Promise.all(files)).join('\n')
  for (const attribute of [
    'data-chat-turn',
    'data-chat-flow-kind',
    'data-chat-group-part',
    'data-chat-node-key',
    'data-conversation-scroll',
    'data-composer-seat',
    'data-sidebar-right-open',
  ]) {
    assert.ok(sources.includes(attribute), 'missing DOM contract ' + attribute)
  }
})

test('a 0.3-shaped tool step still yields a fingerprint observation', () => {
  // 0.3 assistant/message events in the wild carry reasoning/tool-call blocks
  // and a finish chunk with replayState; the parser must keep producing an
  // observation with behavior metrics and a protocol fingerprint.
  const time = 1797132172160
  const event = {
    type: 'assistant/message',
    seq: 12,
    time,
    data: {
      turn: 15,
      step: 40,
      message: {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: 'thinking about the tool call' },
          { type: 'tool-call', id: 'call_0123456789abcdef01234567', name: 'read', arguments: '{\n  "file_path": "a.txt"\n}' },
        ],
        source: {
          kind: 'model',
          provider: 'opencode-go',
          model: 'deepseek-v4.1-flash',
          replayState: {
            response: { kind: 'pi-ai', version: 2, api: 'openai-completions', provider: 'opencode-go', model: 'deepseek-v4.1-flash', responseId: 'gw-1052fce0a205-4e32014', stopReason: 'toolUse' },
            blocks: [{ type: 'reasoning' }, { type: 'tool-call' }],
          },
        },
        id: 'message-1',
      },
      usage: { inputTokens: 1026, outputTokens: 589, totalTokens: 492751, cacheReadTokens: 491136 },
      stream: [
        { type: 'chunk', time, chunk: { type: 'block-start', index: 0, blockType: 'reasoning' } },
        { type: 'chunk', time: time + 20, chunk: { type: 'reasoning-delta', text: 'thinking about the tool call' } },
        { type: 'chunk', time: time + 40, chunk: { type: 'tool-call-delta', name: 'read', argumentsDelta: '{"file_path":"a.txt"}' } },
        {
          type: 'chunk',
          time: time + 60,
          chunk: {
            type: 'finish',
            reason: { kind: 'tool-calls' },
            replayState: {
              response: { kind: 'pi-ai', version: 2, api: 'openai-completions', provider: 'opencode-go', model: 'deepseek-v4.1-flash', responseId: 'gw-1052fce0a205-4e32014', stopReason: 'toolUse' },
              blocks: [{ type: 'reasoning' }, { type: 'tool-call' }],
            },
          },
        },
      ],
    },
  }
  const cursor = createCursor({ id: 'session-v4' })
  const observations = []
  applySessionEvent(cursor, event, (observation) => observations.push(observation))
  assert.equal(observations.length, 1)
  const observation = observations[0]
  assert.match(observation.fingerprint, /^fp_[0-9a-f]{12}$/)
  assert.equal(observation.protocol.api, 'openai-completions')
  assert.equal(observation.tokens.output, 589)
  assert.equal(observation.behavior.textChars, 0, 'a tool-only step has no visible text')
  assert.ok(observation.behavior.reasoningChars > 0)
  assert.ok(Number.isFinite(observation.behavior.tokensPerChar))
})
