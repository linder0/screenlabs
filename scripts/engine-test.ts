// Quick sanity harness for the DOM-free engine pieces.
// Run: npx tsx scripts/engine-test.ts
import { analyzeEvents } from '../src/renderer/src/engine/analyzer'
import { planCamera } from '../src/renderer/src/engine/camera'
import { buildCursorTrack } from '../src/renderer/src/engine/cursor'
import { computeCardLayout, videoPointToCanvas } from '../src/renderer/src/engine/layout'
import { DEFAULT_STYLE, outputDimensions } from '../src/renderer/src/engine/types'
import type { RawEvent } from '../src/shared/types'

let failures = 0
function check(name: string, cond: boolean, detail = ''): void {
  if (!cond) {
    failures++
    console.error(`FAIL ${name} ${detail}`)
  } else {
    console.log(`ok   ${name}`)
  }
}

// Synthetic session: move to top-left area, double-click there, type, then a
// click far away at bottom-right much later.
const events: RawEvent[] = [
  { type: 'meta', videoWidth: 1920, videoHeight: 1080, displayWidth: 1920, displayHeight: 1080 }
]
for (let t = 0; t <= 2; t += 1 / 60) {
  events.push({ type: 'move', t, x: 0.5 - t * 0.15, y: 0.5 - t * 0.15 })
}
events.push({ type: 'down', t: 2.1, x: 0.2, y: 0.2, button: 'left' })
events.push({ type: 'up', t: 2.2, x: 0.2, y: 0.2, button: 'left' })
events.push({ type: 'down', t: 2.9, x: 0.22, y: 0.21, button: 'left' })
events.push({ type: 'up', t: 3.0, x: 0.22, y: 0.21, button: 'left' })
for (let t = 3.2; t < 5.4; t += 0.15) events.push({ type: 'key', t })
events.push({ type: 'down', t: 12.0, x: 0.85, y: 0.85, button: 'left' })
events.push({ type: 'up', t: 12.1, x: 0.85, y: 0.85, button: 'left' })
const duration = 15

// --- Analyzer ---------------------------------------------------------------
const segments = analyzeEvents(events, duration)
check('two attention segments (clustered double click + far click)', segments.length === 2, JSON.stringify(segments))
check('segment 1 centroid near clicks', Math.hypot(segments[0].cx - 0.21, segments[0].cy - 0.205) < 0.02)
check('segment 1 extended by typing', segments[0].end > 5.2, `end=${segments[0].end}`)
check('segment 2 at bottom-right', segments[1].cx > 0.7 && segments[1].cy > 0.7)

// --- Camera -----------------------------------------------------------------
const camera = planCamera(segments, duration, 0.6)
const at0 = camera.evaluate(0)
check('camera starts at full frame', at0.zoom === 1 && at0.cx === 0.5)
const mid1 = camera.evaluate(4.0)
check('camera zoomed during segment 1', mid1.zoom > 1.8, `zoom=${mid1.zoom}`)
check('camera center clamped in bounds', mid1.cx >= 0.5 / mid1.zoom && mid1.cx <= 1 - 0.5 / mid1.zoom)
const between = camera.evaluate(10.0)
check('camera back to full between segments', Math.abs(between.zoom - 1) < 0.01, `zoom=${between.zoom}`)
const mid2 = camera.evaluate(12.6)
check('camera zoomed on segment 2', mid2.zoom > 1.8 && mid2.cx > 0.6, `zoom=${mid2.zoom} cx=${mid2.cx}`)

// Continuity: no frame-to-frame jumps.
let maxJump = 0
let prev = camera.evaluate(0)
for (let t = 1 / 60; t < duration; t += 1 / 60) {
  const cur = camera.evaluate(t)
  maxJump = Math.max(
    maxJump,
    Math.abs(cur.cx - prev.cx),
    Math.abs(cur.cy - prev.cy),
    Math.abs(cur.zoom - prev.zoom) / 3
  )
  prev = cur
}
check('camera path is continuous (max per-frame jump < 0.02)', maxJump < 0.02, `maxJump=${maxJump}`)

// --- Cursor -----------------------------------------------------------------
const cursor = buildCursorTrack(events, duration)
check('cursor has data', cursor.hasData)
const p0 = cursor.position(0)
check('cursor starts near recorded start', Math.hypot(p0.x - 0.5, p0.y - 0.5) < 0.05, JSON.stringify(p0))
const pClick = cursor.position(2.1)
check('cursor near click point at click time', Math.hypot(pClick.x - 0.2, pClick.y - 0.2) < 0.06, JSON.stringify(pClick))
check('pressed during click', cursor.pressed(2.15))
check('not pressed after release', !cursor.pressed(2.5))
check('ripple active right after click', cursor.ripples(2.3).length === 1)
check('no ripple later', cursor.ripples(4.0).length === 0)

// Cursor smoothness.
let maxCursorJump = 0
let prevPos = cursor.position(0)
for (let t = 1 / 120; t < duration; t += 1 / 120) {
  const cur = cursor.position(t)
  maxCursorJump = Math.max(maxCursorJump, Math.hypot(cur.x - prevPos.x, cur.y - prevPos.y))
  prevPos = cur
}
check('cursor path is smooth (max per-sample jump < 0.03)', maxCursorJump < 0.03, `maxJump=${maxCursorJump}`)

// --- Layout (compositor geometry) -------------------------------------------
const noZoom = { cx: 0.5, cy: 0.5, zoom: 1 }
// Source aspect, no padding: card fills the canvas exactly.
const full = computeCardLayout({
  style: { ...DEFAULT_STYLE, padding: 0 },
  camera: noZoom,
  canvasWidth: 1920,
  canvasHeight: 1080,
  videoWidth: 1920,
  videoHeight: 1080
})
check('no-pad card fills canvas', Math.abs(full.cardW - 1920) < 0.5 && Math.abs(full.cardH - 1080) < 0.5, JSON.stringify(full))
check('no-pad card at origin', Math.abs(full.cardX) < 0.5 && Math.abs(full.cardY) < 0.5)
check('cornerRadius 0 => square', full.radius === 0)

// Padding shrinks the card and centers it.
const padded = computeCardLayout({
  style: { ...DEFAULT_STYLE, padding: 0.1 },
  camera: noZoom,
  canvasWidth: 1000,
  canvasHeight: 1000,
  videoWidth: 1000,
  videoHeight: 1000
})
check('padding shrinks card', padded.cardW < 1000 && padded.cardW === 800, `cardW=${padded.cardW}`)
check('padded card centered', Math.abs(padded.cardX - 100) < 0.5 && Math.abs(padded.cardY - 100) < 0.5)

// Portrait output of landscape source letterboxes (card narrower than canvas height).
const out = outputDimensions('9:16', 1920, 1080)
const portrait = computeCardLayout({
  style: { ...DEFAULT_STYLE, padding: 0 },
  camera: noZoom,
  canvasWidth: out.width,
  canvasHeight: out.height,
  videoWidth: 1920,
  videoHeight: 1080
})
check('portrait keeps source aspect', Math.abs(portrait.cardW / portrait.cardH - 1920 / 1080) < 0.01)
check('portrait letterboxed (card shorter than frame)', portrait.cardH < out.height)

// Camera centering: focal point maps to card center; zoom enlarges the draw.
const zoomed = computeCardLayout({
  style: { ...DEFAULT_STYLE, padding: 0 },
  camera: { cx: 0.25, cy: 0.75, zoom: 2 },
  canvasWidth: 1920,
  canvasHeight: 1080,
  videoWidth: 1920,
  videoHeight: 1080
})
const [fx, fy] = videoPointToCanvas(zoomed, 1920, 1080, 0.25, 0.75)
check('camera focal point maps to card center', Math.abs(fx - 960) < 0.5 && Math.abs(fy - 540) < 0.5, `${fx},${fy}`)
check('zoom doubles draw scale', Math.abs(zoomed.scale - (1920 / 1920) * 2) < 1e-6)

if (failures > 0) {
  console.error(`\n${failures} failure(s)`)
  process.exit(1)
}
console.log('\nall engine checks passed')
