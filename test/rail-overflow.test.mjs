import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'

const read = async (relative) => (await fs.readFile(new URL('../' + relative, import.meta.url), 'utf8')).replace(/\r\n/g, '\n')

test('the rail never animates a card from a position outside the lane', async () => {
  const rail = await read('client/rail.js')
  // Measured rects are filtered before they can become an animation source.
  assert.match(rail, /railLaneRect\(raw, \{ top: laneTop, bottom: laneBottom \}\)/)
  // Creation, reflow and exit all clamp to the lane top.
  assert.match(rail, /Math\.max\(rect\.top, laneTop\)/)
  assert.match(rail, /const flipRect = rect[\s\S]*?fromRect: flipRect,/)
  assert.match(rail, /railLaneRect\(measured, \{ top: lane\.top, bottom: lane\.bottom \}\)/)
  // Old raw sources are gone.
  assert.doesNotMatch(rail, /fromTop = rect \? rect\.top : target\.top/)
  assert.doesNotMatch(rail, /fromRect: rect,/)
})

test('the lane never extends past the composer at the bottom', async () => {
  const rail = await read('client/rail.js')
  assert.match(rail, /const lane = railLane\(\{[\s\S]*?cardHeight: cardH,/)
  assert.match(rail, /const canPlace = lane\.fits/)
  assert.match(rail, /const bottomY = Math\.max\(topY, safeBottom - cardH - 4\)/)
  assert.match(rail, /derived\.top && canPlace/)
  assert.match(rail, /derived\.bottom && canPlace/)
  // The old minimum-lane expansion (which pushed bottom cards over the input
  // box) must not come back.
  assert.doesNotMatch(rail, /safeBottom = Math\.max\(safeTop \+ cardH/)
})

test('the layer clips both edges from the geometry values', async () => {
  const rail = await read('client/rail.js')
  assert.match(rail, /const lane = railLane\(\{[\s\S]*?clipTop: clip\.top > 0 \? clip\.top : Number\(geometry\.current\.clipTop\)/)
  assert.match(rail, /const clipPath = \(lane\.top > 0 \|\| lane\.bottom < window\.innerHeight\)/)
  assert.match(rail, /Math\.round\(window\.innerHeight - lane\.bottom\)/)
})

test('the placeholder card and status pill stay inside the lane', async () => {
  const rail = await read('client/rail.js')
  assert.match(rail, /const placeholderTop = \(\(\) => \{/)
  assert.match(rail, /transform: 'translate3d\(0,' \+ placeholderTop \+ 'px,0\)'/)
  assert.match(rail, /const statusBottom = Math\.max\(8, window\.innerHeight - lane\.bottom \+ 8\)/)
})

test('the adapter measures pinned top chrome and caps the bottom at the composer', async () => {
  const adapter = await read('client/visible-turn-adapter.js')
  assert.match(adapter, /function topChromeBottom\(flowRect\) \{/)
  assert.match(adapter, /const chromeBottom = topChromeBottom\(flowRect\)/)
  assert.match(adapter, /clipTop = railSafeTop\(\{ clipTop, chromeBottom, flowTop: flowRect\.top \}\)/)
  assert.match(adapter, /chromeBottom,/)
  assert.match(adapter, /document\.elementFromPoint/)
  assert.match(adapter, /\(fixed\|sticky\|absolute\)/)
  // The composer clamp must not be skipped when the lane top moved.
  assert.match(adapter, /if \(box\.height > 20\) \{/)
  assert.match(adapter, /clipBottom = Math\.min\(clipBottom, Math\.max\(clipTop, box\.top - 8\)\)/)
  assert.match(adapter, /clipBottom = Math\.max\(clipTop, Math\.min\(clipBottom, window\.innerHeight\)\)/)
})

test('the legacy fallback widget gets the same chrome and composer guards', async () => {
  const widget = await read('public/widget.js')
  assert.match(widget, /function topChromeBottom\(flowRect\) \{/)
  assert.match(widget, /var safeTop = Math\.max\(0, topChromeBottom\(flowRect\)\)/)
  assert.match(widget, /var safeBottom = window\.innerHeight/)
  assert.match(widget, /cardTop \+ 45 > safeBottom/)
  assert.match(widget, /layer\.style\.clipPath = \(safeTop > 0 \|\| safeBottom < window\.innerHeight\)/)
  assert.match(widget, /var cardTop = Math\.max\(entry\.top, lastBottom \+ 4, safeTop \+ 8\)/)
})

test('the shipped client bundle carries the lane guards', async () => {
  const built = await read('client.js')
  assert.match(built, /function railSafeTop\(/)
  assert.match(built, /function railLane\(/)
  assert.match(built, /function railLaneRect\(/)
  assert.match(built, /function topChromeBottom\(flowRect\)/)
  assert.match(built, /const flipRect = rect/)
  assert.match(built, /const placeholderTop = \(\(\) => \{/)
})
