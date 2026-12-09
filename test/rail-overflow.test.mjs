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
  assert.match(rail, /railLaneRect\(measured, \{ top: laneTop/)
  // Old raw sources are gone.
  assert.doesNotMatch(rail, /fromTop = rect \? rect\.top : target\.top/)
  assert.doesNotMatch(rail, /fromRect: rect,/)
})

test('the placeholder card and status pill stay inside the lane', async () => {
  const rail = await read('client/rail.js')
  assert.match(rail, /const placeholderTop = \(\(\) => \{/)
  assert.match(rail, /transform: 'translate3d\(0,' \+ placeholderTop \+ 'px,0\)'/)
  assert.match(rail, /const statusBottom = Math\.max\(8, Math\.min\(96,/)
})

test('the layer clips from the scroller top even before the clip state syncs', async () => {
  const rail = await read('client/rail.js')
  assert.match(rail, /const clipTop = clip\.top > 0 \? clip\.top : Math\.max\(0, Number\(geometry\.current\.clipTop\) \|\| 0\)/)
  assert.match(rail, /const safeTop = Math\.max\(0, Number\(layout\.clipTop\) \|\| 0\)/)
  assert.match(rail, /const safeBottom = Math\.max\(safeTop \+ cardH \+ 16, Number\(layout\.clipBottom\) \|\| window\.innerHeight\)/)
})

test('the adapter measures pinned top chrome and folds it into the lane', async () => {
  const adapter = await read('client/visible-turn-adapter.js')
  assert.match(adapter, /function topChromeBottom\(flowRect\) \{/)
  assert.match(adapter, /const chromeBottom = topChromeBottom\(flowRect\)/)
  assert.match(adapter, /clipTop = railSafeTop\(\{ clipTop, chromeBottom, flowTop: flowRect\.top \}\)/)
  assert.match(adapter, /chromeBottom,/)
  assert.match(adapter, /document\.elementFromPoint/)
  assert.match(adapter, /\(fixed\|sticky\|absolute\)/)
})

test('the legacy fallback widget gets the same chrome guard', async () => {
  const widget = await read('public/widget.js')
  assert.match(widget, /function topChromeBottom\(flowRect\) \{/)
  assert.match(widget, /var safeTop = Math\.max\(0, topChromeBottom\(flowRect\)\)/)
  assert.match(widget, /layer\.style\.clipPath = safeTop > 0/)
  assert.match(widget, /var cardTop = Math\.max\(entry\.top, lastBottom \+ 4, safeTop \+ 8\)/)
})

test('the shipped client bundle carries the lane guards', async () => {
  const built = await read('client.js')
  assert.match(built, /function railSafeTop\(/)
  assert.match(built, /function railLaneRect\(/)
  assert.match(built, /function topChromeBottom\(flowRect\)/)
  assert.match(built, /const flipRect = rect/)
  assert.match(built, /const placeholderTop = \(\(\) => \{/)
})
