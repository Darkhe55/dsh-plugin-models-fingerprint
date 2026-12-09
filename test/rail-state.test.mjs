import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'

async function loadRailState() {
  const source = await fs.readFile(new URL('../client/rail-state.js', import.meta.url), 'utf8')
  return new Function(source + '\nreturn { railVisibility, railHidden, railCardPointerEvents, railLayerChrome, railSafeTop, railLane, railLaneRect, deriveRailTargets, validateRailTargets, layoutMiddleCards, chooseRailMapping, railJumpDetected, RailSnapshotTracker }')()
}

const turn = (turn, id = 's:turn:' + turn) => ({ id, turn, verdictLabel: 'test' })
const row = (domTurn, top, bottom) => ({ domTurn, top, bottom, segments: [{ top: Math.max(0, top), bottom: Math.min(500, bottom) }] })
const snapshot = (rows) => ({ rows })
const viewport = { clipTop: 0, clipBottom: 500 }

test('rail is hidden without a chat flow or visible conversation rows', async () => {
  const { railVisibility } = await loadRailState()
  assert.equal(railVisibility({ on: true, flow: null, rows: [row(1, 0, 100)] }), false)
  assert.equal(railVisibility({ on: true, flow: {}, rows: [] }), false)
  assert.equal(railVisibility({ on: false, flow: {}, rows: [row(1, 0, 100)] }), false)
  assert.equal(railVisibility({ on: true, flow: {}, rows: [row(1, 0, 100)] }), true)
})

test('a recycled DOM node cannot keep its old turn identity', async () => {
  const { deriveRailTargets } = await loadRailState()
  const turns = [turn(783), turn(784), turn(785), turn(786)]
  const before = deriveRailTargets(snapshot([
    row(783, -100, -40),
    row(784, 40, 140),
    row(785, -80, -10),
    row(786, 220, 320),
  ]), turns, { offset: 0 }, viewport, new Map([['s:turn:785', 'top']]))
  assert.equal(before.top.turn.turn, 785)
  assert.deepEqual(before.middle.map((entry) => entry.turn.turn), [784, 786])
  const after = deriveRailTargets(snapshot([
    row(783, -80, -10),
    row(784, 40, 140),
    row(786, 220, 320),
  ]), turns, { offset: 0 }, viewport, new Map([['s:turn:783', 'top'], ['s:turn:785', 'top']]))
  assert.equal(after.top.turn.turn, 783)
  assert.equal(after.middle.some((entry) => entry.turn.turn === 785), false)
  assert.equal(new Set([after.top, ...after.middle].filter(Boolean).map((entry) => entry.turn.id)).size, 3)
})

test('the reported 786/785/784/783 scroll sequence has one card per turn and recovers in reverse', async () => {
  const { deriveRailTargets, validateRailTargets } = await loadRailState()
  const turns = [turn(783), turn(784), turn(785), turn(786)]
  const upward = deriveRailTargets(snapshot([
    row(783, -100, -40),
    row(784, -20, 80),
    row(785, -80, -10),
    row(786, 120, 220),
  ]), turns, { offset: 0 }, viewport, new Map([['s:turn:785', 'top'], ['s:turn:784', 'middle'], ['s:turn:786', 'middle']]))
  validateRailTargets(upward)
  assert.equal(upward.top.turn.turn, 785)
  assert.ok(upward.middle.some((entry) => entry.turn.turn === 784))
  assert.equal(upward.ids.size, 3)
  const reverse = deriveRailTargets(snapshot([
    row(784, 40, 140),
    row(785, 180, 280),
    row(786, 320, 420),
  ]), turns, { offset: 0 }, viewport, new Map([['s:turn:784', 'middle'], ['s:turn:785', 'top'], ['s:turn:786', 'middle']]))
  validateRailTargets(reverse)
  assert.equal(reverse.top, null, '785 leaves the top slot when it becomes visible')
  assert.deepEqual(reverse.middle.map((entry) => entry.turn.turn), [784, 785, 786])
  assert.equal(reverse.ids.size, 3)
})

test('top hysteresis uses position, never a pinned turn', async () => {
  const { deriveRailTargets } = await loadRailState()
  const turns = [turn(1), turn(2)]
  const held = deriveRailTargets(snapshot([row(1, -50, 10), row(2, 100, 200)]), turns, { offset: 0 }, viewport, new Map([['s:turn:1', 'top']]))
  assert.equal(held.top.turn.turn, 1, 'still top while within the leave threshold')
  const released = deriveRailTargets(snapshot([row(1, -50, 40), row(2, 100, 200)]), turns, { offset: 0 }, viewport, new Map([['s:turn:1', 'top']]))
  assert.equal(released.top, null)
  assert.equal(released.middle[0].turn.turn, 1)
})

test('middle layout never stacks cards and reports overflow as collapsed', async () => {
  const { layoutMiddleCards } = await loadRailState()
  const items = Array.from({ length: 8 }, (_, index) => ({
    id: 't' + index,
    anchorTop: index * 60,
    anchorBottom: index * 60 + 40,
    center: index * 60 + 20,
  }))
  const result = layoutMiddleCards(items, { top: 0, bottom: 128, cardHeight: 40, gap: 4 })
  assert.equal(result.items.length, 3)
  assert.equal(result.collapsed, 5)
  assert.equal(result.collapsedIds.length, 5)
  const tops = result.items.map((item) => item.top)
  assert.equal(new Set(tops).size, tops.length)
  for (let index = 1; index < tops.length; index += 1) assert.ok(tops[index] - tops[index - 1] >= 44)
  assert.ok(tops.every((top) => top >= 0 && top + 40 <= 128))
  const tooSmall = layoutMiddleCards(items, { top: 0, bottom: 30, cardHeight: 40, gap: 4 })
  assert.equal(tooSmall.items.length, 0)
  assert.equal(tooSmall.collapsed, 8)
})

test('ambiguous offsets keep the previous offset instead of the first candidate', async () => {
  const { chooseRailMapping } = await loadRailState()
  const twoRows = chooseRailMapping([10, 11, 12], [110, 111], { offset: 0, confidence: 0.7 })
  assert.equal(twoRows.offset, 0)
  assert.ok(twoRows.confidence <= 0.7)
  const threeRows = chooseRailMapping([10, 11, 12], [110, 111, 112], { offset: 0, confidence: 0 })
  assert.equal(threeRows.offset, 0, 'pairwise arithmetic is not evidence for an offset')
  assert.equal(threeRows.confidence, 0)
  const confirmed = chooseRailMapping([110, 111, 112], [210, 211, 212], { offset: 100, confidence: 1 })
  assert.equal(confirmed.offset, 100, 'an already confirmed offset remains usable when direct evidence is absent')
})

test('opening the canvas or the right sidebar hides the rail', async () => {
  const { railHidden } = await loadRailState()
  assert.equal(railHidden({ canvasOpen: false, rightbarOpen: false }), false)
  assert.equal(railHidden({ canvasOpen: true, rightbarOpen: false }), true)
  assert.equal(railHidden({ canvasOpen: false, rightbarOpen: true }), true)
  assert.equal(railHidden({}), false)
})

test('a hidden rail leaves hit-testing instead of only fading out', async () => {
  const { railCardPointerEvents, railLayerChrome } = await loadRailState()
  const shown = railLayerChrome({ hidden: false })
  assert.equal(shown.opacity, 1)
  assert.equal(shown.visibility, 'visible')
  const hidden = railLayerChrome({ hidden: true })
  assert.equal(hidden.opacity, 0)
  assert.equal(hidden.visibility, 'hidden')
  // The fade stays, but the visibility flip waits for it while the cards are
  // gated immediately, so an invisible card cannot swallow a click.
  assert.match(hidden.transition, /opacity 160ms/)
  assert.match(hidden.transition, /visibility 0s linear 160ms/)
  assert.equal(railCardPointerEvents({ hidden: false, visible: true }), 'auto')
  assert.equal(railCardPointerEvents({ hidden: false, visible: false }), 'none')
  assert.equal(railCardPointerEvents({ hidden: true, visible: true }), 'none')
  assert.equal(railCardPointerEvents({ hidden: true, visible: false }), 'none')
})

test('jump detection and stable-snapshot timeout are bounded but not permanent', async () => {
  const { railJumpDetected, RailSnapshotTracker } = await loadRailState()
  assert.equal(railJumpDetected(snapshot([row(1, 0, 10)]), snapshot([row(9, 0, 10)]), { scrollDelta: 300 }), 'scroll')
  assert.equal(railJumpDetected(snapshot([row(1, 0, 10)]), snapshot([row(2, 0, 10)]), {}), 'no-common-turn')
  const tracker = new RailSnapshotTracker({ maxWaitMs: 600 })
  const first = tracker.observe('a', 0)
  assert.equal(first.stable, false)
  const second = tracker.observe('a', 16)
  assert.equal(second.stable, true)
  tracker.reset()
  tracker.observe('b', 0)
  const later = tracker.observe('b', 600)
  assert.equal(later.timedOut, true)
  assert.equal(later.stable, true)
})

test('the card lane starts below the scroller and any pinned top chrome', async () => {
  const { railSafeTop } = await loadRailState()
  assert.equal(railSafeTop({}), 0)
  assert.equal(railSafeTop({ clipTop: 60 }), 60)
  assert.equal(railSafeTop({ clipTop: 0, chromeBottom: 48 }), 48, 'an overlay header wins over a scroller that starts at the viewport top')
  assert.equal(railSafeTop({ clipTop: 60, chromeBottom: 48 }), 60)
  assert.equal(railSafeTop({ clipTop: 60, chromeBottom: 90 }), 90)
  assert.equal(railSafeTop({ clipTop: 60, flowTop: 64 }), 64)
  assert.equal(railSafeTop({ clipTop: 60, flowTop: -200 }), 60, 'a scrolled flow reports a negative top')
  assert.equal(railSafeTop({ clipTop: -5 }), 0)
})

test('a rectangle outside the lane is rejected instead of used as an animation source', async () => {
  const { railLaneRect } = await loadRailState()
  assert.equal(railLaneRect(null), null)
  assert.equal(railLaneRect({ top: -9999, bottom: -9941, width: 176, height: 58 }), null, 'the mount fallback -9999 must never animate across the header')
  assert.equal(railLaneRect({ top: 400, bottom: 458, width: 176, height: 58 }, { top: 60, bottom: 200 }), null)
  assert.deepEqual(
    railLaneRect({ top: 70, bottom: 128, width: 176, height: 58 }, { top: 60, bottom: 500 }),
    { top: 70, bottom: 128, width: 176, height: 58 },
  )
  const clamped = railLaneRect({ top: 40, bottom: 98, width: 176, height: 58 }, { top: 60, bottom: 500 })
  assert.equal(clamped.top, 60, 'a partially clipped source is clamped to the lane top')
  assert.equal(railLaneRect({ top: 10, bottom: 30, width: 176 }, { top: 60, bottom: 90 }), null, 'a source fully above the lane is rejected')
})

test('the lane never extends past the composer and reports when it cannot fit a card', async () => {
  const { railLane } = await loadRailState()
  assert.deepEqual(
    railLane({ clipTop: 60, clipBottom: 592, viewportHeight: 700, cardHeight: 58 }),
    { top: 60, bottom: 592, room: 532, fits: true },
  )
  // A bottom beyond the viewport is clamped, never expanded.
  assert.equal(railLane({ clipTop: 60, clipBottom: 900, viewportHeight: 700, cardHeight: 58 }).bottom, 700)
  // The old minimum-lane expansion must not reappear: a short lane stays short.
  const tight = railLane({ clipTop: 60, clipBottom: 100, viewportHeight: 700, cardHeight: 58 })
  assert.equal(tight.bottom, 100)
  assert.equal(tight.fits, false)
  // No measured bottom yet: the viewport is the only bound.
  assert.deepEqual(
    railLane({ clipTop: 0, clipBottom: 0, viewportHeight: 700, cardHeight: 58 }),
    { top: 0, bottom: 700, room: 700, fits: true },
  )
  // A top below the bottom collapses to an empty lane.
  assert.deepEqual(
    railLane({ clipTop: 640, clipBottom: 600, viewportHeight: 700, cardHeight: 58 }),
    { top: 640, bottom: 640, room: 0, fits: false },
  )
})
