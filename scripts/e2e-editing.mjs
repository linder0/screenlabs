// Interactive editing smoke test against `npm run dev:e2e` (CDP).
// Assumes a project is already open (run `npm run test:e2e` first).
import puppeteer from 'puppeteer-core'

const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const editor = (await browser.pages()).find((p) => /^http:\/\/(localhost|127\.0\.0\.1):\d+\/?$/.test(p.url()))
if (!editor) throw new Error('editor window not found')
if (!(await editor.evaluate(() => window.recorder.isolated))) {
  throw new Error('refusing to drive the visible app; start it with `npm run dev:e2e`')
}

const clipCount = () =>
  editor.evaluate(
    () => document.querySelectorAll('[data-track-layout="ripple"] > [data-clip-id]').length
  )
const laneState = () =>
  editor.evaluate(() => {
    const lane = document.querySelector('[data-track-layout="ripple"]')
    return {
      clips: lane?.querySelectorAll(':scope > [data-clip-id]').length ?? -1,
      duration: document.body.innerText.match(/\/ (\d\d:\d\d)/)?.[1] ?? null,
      shelf: document.querySelectorAll('[draggable="true"]').length
    }
  })

console.log('initial:', JSON.stringify(await laneState()))

// --- Seek to the middle by dragging the ruler, then split ---------------------
await editor.evaluate(() => {
  // Seek via the ruler's pointer handler at 50% of the content width.
  const ruler = document.querySelector('.h-\\[22px\\]')
  const rect = ruler.getBoundingClientRect()
  ruler.dispatchEvent(new PointerEvent('pointerdown', { clientX: rect.left + rect.width / 2, bubbles: true }))
  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
})
await sleep(400)
await editor.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true })))
await sleep(600)
const afterSplit = await laneState()
console.log('after split:', JSON.stringify(afterSplit))
if (afterSplit.clips !== 2) throw new Error(`expected 2 clips after split, got ${afterSplit.clips}`)

// --- Undo restores one clip ----------------------------------------------------
await editor.evaluate(() =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }))
)
await sleep(400)
const afterUndo = await laneState()
console.log('after undo:', JSON.stringify(afterUndo))
if (afterUndo.clips !== 1) throw new Error(`expected 1 clip after undo, got ${afterUndo.clips}`)

// --- Redo, select second clip, delete it ---------------------------------------
await editor.evaluate(() =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, bubbles: true }))
)
await sleep(400)
await editor.evaluate(() => {
  const lane = document.querySelector('[data-track-layout="ripple"]')
  const blocks = [...lane.querySelectorAll(':scope > [data-clip-id]')]
  const target = blocks[1]
  const rect = target.getBoundingClientRect()
  target.dispatchEvent(new PointerEvent('pointerdown', { clientX: rect.left + rect.width / 2, button: 0, bubbles: true }))
  window.dispatchEvent(new PointerEvent('pointerup', { clientX: rect.left + rect.width / 2, bubbles: true }))
})
await sleep(300)
await editor.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true })))
await sleep(400)
const afterDelete = await laneState()
console.log('after delete:', JSON.stringify(afterDelete))
if (afterDelete.clips !== 1) throw new Error(`expected 1 clip after delete, got ${afterDelete.clips}`)

// --- Paste an image from the system clipboard (supapaste path) ------------------
await editor.evaluate(() => window.dispatchEvent(new ClipboardEvent('paste')))
await sleep(2500)
const afterPaste = await laneState()
console.log('after paste:', JSON.stringify(afterPaste))
if (afterPaste.clips !== 2) throw new Error(`expected 2 clips after paste, got ${afterPaste.clips}`)

// --- Verify autosave persisted the document -------------------------------------
await sleep(1200)
const persisted = await editor.evaluate(async () => {
  const projects = await window.projects.list()
  const meta = await window.projects.open(projects[0].folder)
  return {
    clips: meta.doc.clips.length,
    assets: meta.doc.assets.length,
    kinds: meta.doc.assets.map((a) => a.kind)
  }
})
console.log('persisted doc:', JSON.stringify(persisted))
if (persisted.clips !== 2) throw new Error('persisted doc clip count mismatch')

await browser.disconnect()
console.log('editing e2e done')
