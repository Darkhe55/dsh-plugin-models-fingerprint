import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'

const read = async (relative) => (await fs.readFile(new URL('../' + relative, import.meta.url), 'utf8')).replace(/\r\n/g, '\n')

async function loadAnimator() {
  const source = await fs.readFile(new URL('../client/animator.js', import.meta.url), 'utf8')
  return new Function(source + '\nreturn SlotAnimator')()
}

function fakeNode() {
  const animations = []
  const node = {
    animations,
    style: {},
    animate(frames, options) {
      const animation = {
        id: options.id,
        frames,
        options,
        playState: 'running',
        committed: false,
        cancelled: false,
        cancel() { this.cancelled = true; this.playState = 'idle' },
        commitStyles() { this.committed = true },
        onfinish: null,
        oncancel: null,
      }
      animations.push(animation)
      return animation
    },
  }
  return node
}

test('cancelling an exit still runs the owner cleanup', async () => {
  const SlotAnimator = await loadAnimator()
  const animator = new SlotAnimator({ eased: 'linear', reduced: false, cardWidth: 176 })
  const node = fakeNode()
  const reasons = []
  animator.eject(node, {
    fromTransform: 'translate3d(0,0,0)',
    fromOpacity: 1,
    toTransform: 'translate3d(0,100px,0)',
    motionScale: 1,
    onDone: (reason) => reasons.push(reason),
  })
  const eject = animator.animation(node, 'mf-eject')
  assert.equal(reasons.length, 0, 'cleanup must wait for the animation to end')
  // A scroll jump cancels every animation; the exiting card used to keep its
  // node, its visual entry and its slot forever because onfinish never fires.
  animator.cancelAll([node])
  assert.equal(eject.cancelled, true)
  assert.deepEqual(reasons, ['cancel'])
  assert.equal(animator.animation(node, 'mf-eject'), null)
})

test('an exit cleans up once even when it finishes and is then cancelled', async () => {
  const SlotAnimator = await loadAnimator()
  const animator = new SlotAnimator({ eased: 'linear', reduced: false, cardWidth: 176 })
  const node = fakeNode()
  const reasons = []
  animator.eject(node, {
    fromTransform: 'translate3d(0,0,0)',
    fromOpacity: 1,
    toTransform: 'translate3d(0,100px,0)',
    motionScale: 1,
    onDone: (reason) => reasons.push(reason),
  })
  const eject = animator.animation(node, 'mf-eject')
  eject.playState = 'finished'
  eject.onfinish()
  assert.deepEqual(reasons, ['finish'])
  animator.cancelAll([node])
  assert.deepEqual(reasons, ['finish'], 'a finished exit must not be cleaned up twice')
})

test('the rail flushes exit records on a jump and guards a returning card', async () => {
  const rail = await read('client/rail.js')
  assert.match(rail, /let schedule = null/)
  assert.match(rail, /animator\.cancelAll\(cardRefs\.current\.values\(\)\)\s*\n\s*flushExiting\(\)/)
  assert.match(rail, /const token = \{ turn, zone: previous\.zone, done: false \}/)
  assert.match(rail, /if \(exiting\.current\.get\(id\) !== token\) return/)
  assert.match(rail, /exiting\.current\.delete\(id\)\s*\n\s*visual\.current\.delete\(id\)/)
  // The scheduler must never be an undeclared assignment again.
  assert.doesNotMatch(rail, /this\.state = \{ failed: false \}\n/)
})

test('a render error no longer blanks the rail for the rest of the session', async () => {
  const rail = await read('client/rail.js')
  assert.match(rail, /this\.state = \{ failed: false, attempt: 0 \}/)
  assert.match(rail, /if \(attempt > 3\) return/)
  assert.match(rail, /this\.setState\(\{ failed: false, attempt \}\)/)
  assert.match(rail, /componentWillUnmount\(\) \{/)
})

test('the status pill stays inside the card lane instead of the chat flow', async () => {
  const rail = await read('client/rail.js')
  assert.match(rail, /const statusWidth = Math\.max\(56, laneRight - laneLeft\)/)
  assert.match(rail, /left: 'auto',\s*\n\s*right: 'var\(--mf-rail-right/)
  assert.match(rail, /maxWidth: statusWidth,/)
  // The old placement started at the lane's right edge and grew over messages.
  assert.doesNotMatch(rail, /left: Math\.max\(8, geometry\.current\.left \|\| 8\),/)
})

test('the fallback widget gives up its surfaces when the native rail appears', async () => {
  const widget = await read('public/widget.js')
  // onWidgetScroll used to be declared inside start(), so the native teardown
  // threw a ReferenceError before it removed anything.
  assert.match(widget, /^  function onWidgetScroll\(\) \{/m)
  assert.doesNotMatch(widget, /^    function onWidgetScroll\(\) \{/m)
  assert.match(widget, /function teardownForNative\(\) \{/)
  assert.match(widget, /railLayer\.parentNode\.removeChild\(railLayer\)/)
  assert.match(widget, /root\.parentNode\.removeChild\(root\)/)
  assert.match(widget, /if \(window\.__dshModelFingerprintNative\) \{\s*\n\s*teardownForNative\(\)\s*\n\s*return\s*\n\s*\}/)
  assert.doesNotMatch(widget, /window\.removeEventListener\('scroll', onWidgetScroll, true\)\s*\n\s*if \(timer\)/)
})

test('the shipped bundle carries the recovery guards', async () => {
  const built = await read('client.js')
  assert.match(built, /let schedule = null/)
  assert.match(built, /flushExiting\(\)/)
  assert.match(built, /settle\(state, node, 'cancel'\)/)
  assert.match(built, /const statusWidth = Math\.max\(56, laneRight - laneLeft\)/)
})

async function loadRailState() {
  const source = await fs.readFile(new URL('../client/rail-state.js', import.meta.url), 'utf8')
  return new Function(source + '\nreturn { railMiddleBand, deriveRailTargets, validateRailTargets }')()
}

async function loadGeometry() {
  const source = await fs.readFile(new URL('../client/geometry.js', import.meta.url), 'utf8')
  return new Function(source + '\nreturn TurnGeometry')()
}

test('a short lane drops the boundary reservation instead of every visible turn', async () => {
  const { railMiddleBand } = await loadRailState()
  // A 144px lane reserving both 58px boundary slots leaves 20px: zero capacity.
  const starved = railMiddleBand({
    top: 8, bottom: 152, topSlot: 72, bottomSlot: 92,
    cardHeight: 58, gap: 4, middleCount: 3, hasTop: true, hasBottom: true,
  })
  assert.equal(starved.useTop && starved.useBottom, false, 'one reservation must go')
  assert.ok(starved.capacity >= 1, 'a visible turn must still fit')
  const roomy = railMiddleBand({
    top: 8, bottom: 692, topSlot: 72, bottomSlot: 632,
    cardHeight: 58, gap: 4, middleCount: 3, hasTop: true, hasBottom: true,
  })
  assert.equal(roomy.useTop, true)
  assert.equal(roomy.useBottom, true)
  assert.ok(roomy.capacity >= 3)
  // With no visible turn there is nothing to starve: keep both boundary cards.
  const idle = railMiddleBand({
    top: 8, bottom: 152, topSlot: 72, bottomSlot: 92,
    cardHeight: 58, gap: 4, middleCount: 0, hasTop: true, hasBottom: true,
  })
  assert.equal(idle.useTop, true)
  assert.equal(idle.useBottom, true)
})

test('a visible turn pinned to a boundary zone is not dropped', async () => {
  const { deriveRailTargets, validateRailTargets } = await loadRailState()
  const turns = [{ id: 'a', turn: 1 }, { id: 'b', turn: 2 }]
  const rows = [
    { domTurn: 1, turnTop: -40, turnBottom: 10, anchorTop: -30, anchorBottom: 10 },
    { domTurn: 2, turnTop: -80, turnBottom: 25, anchorTop: -70, anchorBottom: 25 },
  ]
  // Both are still partly visible and both were top cards last frame.
  const targets = deriveRailTargets({ rows }, turns, { offset: 0 }, { clipTop: 0, clipBottom: 500 }, new Map([['a', 'top'], ['b', 'top']]))
  validateRailTargets(targets)
  assert.equal(targets.top.turn.id, 'b', 'the lower of the two keeps the fixed slot')
  assert.ok(targets.middle.some((entry) => entry.turn.id === 'a'), 'the other visible turn must not vanish')
})

test('the bracket covers the whole final reply, not only its last step', async () => {
  const TurnGeometry = await loadGeometry()
  const rect = (top, height) => ({ top, bottom: top + height, height, left: 0, right: 100, width: 100 })
  const rows = [
    { kind: 'user', step: null, groupPart: null, insideProcess: false, order: 0, height: 40, rect: rect(0, 40) },
    { kind: 'assistant-step', step: 1, groupPart: 'reasoning', insideProcess: true, order: 1, height: 60, rect: rect(45, 60) },
    { kind: 'tool-call', step: 1, groupPart: null, insideProcess: false, order: 2, height: 40, rect: rect(110, 40) },
    { kind: 'assistant-step', step: 2, groupPart: null, insideProcess: false, order: 3, height: 80, rect: rect(160, 80) },
    { kind: 'assistant-step', step: 2, groupPart: null, insideProcess: false, order: 4, height: 60, rect: rect(250, 60) },
  ]
  const span = TurnGeometry.canonicalAnchor(rows, 0, 400)
  assert.equal(span.row.order, 4, 'the canonical row is still the last reply step')
  // The run stops at the tool call, so the bracket covers both reply rows.
  assert.equal(span.anchorTop, 160)
  assert.equal(span.anchorBottom, 310)
})

test('the adapter follows the official Chat contract instead of guessing', async () => {
  const adapter = await read('client/visible-turn-adapter.js')
  // The official viewport binds its scrollport through this attribute.
  assert.match(adapter, /flow\.closest \? flow\.closest\('\[data-conversation-scroll\]'\) : null/)
  // Official hidden markers must not contribute geometry.
  assert.match(adapter, /node\.hasAttribute\('data-turn-process-hidden'\)/)
  assert.match(adapter, /node\.closest\('\[hidden\]'\)/)
  // A reply clipped by a capped process body must be measured against the body.
  assert.match(adapter, /node\.closest\('\[data-step-process-body\]'\)/)
  // `data-chat-flow` also marks a process group's content box.
  assert.match(adapter, /node\.hasAttribute\('data-step-process-content'\)/)
})

test('the bracket is rigid with its card', async () => {
  const rail = await read('client/rail.js')
  assert.doesNotMatch(rail, /transition: 'opacity 160ms ease, top 140ms ease, height 140ms ease'/)
  assert.match(rail, /transition: 'opacity 160ms ease, transform 220ms/)
})
