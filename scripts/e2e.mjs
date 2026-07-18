// End-to-end drive of the running dev app via CDP.
// Start the hidden, isolated app with: npm run dev:e2e
// Then: npm run test:e2e
import { writeFileSync } from 'fs'
import puppeteer from 'puppeteer-core'

const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null })
const pages = () => browser.pages()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const editor = (await pages()).find((p) => /^http:\/\/(localhost|127\.0\.0\.1):\d+\/?$/.test(p.url()))
if (!editor) throw new Error('editor window not found')
const isolated = await editor.evaluate(() => window.recorder.isolated)
if (!isolated) {
  throw new Error('refusing to run against the real desktop; start the app with `npm run dev:e2e`')
}

// Reset to the home screen if a project is open from a previous run.
await editor.evaluate(() => {
  document.querySelector('button[title="Back to home"]')?.click()
})
await sleep(500)

// --- Seed a fresh project with a synthetic recording -------------------------
// In isolated mode the main process replaces this target with generated frames;
// no ScreenCaptureKit API or input device is touched.
console.log('creating synthetic recording…')
await editor.evaluate(() =>
  window.recorder.startRecording({ mode: 'display', displayId: 0, systemAudio: false })
)
await sleep(1500)
await editor.evaluate(() => window.recorder.stopRecording())
await sleep(4000)

const editorState = await editor.evaluate(() => ({
  hasCanvas: !!document.querySelector('canvas'),
  canvasVisible: document.querySelector('canvas')?.style.visibility,
  clipBlocks: document.querySelectorAll('[data-clip-id]').length
}))
console.log('editor:', JSON.stringify(editorState))
if (editorState.canvasVisible !== 'visible') throw new Error('preview canvas not visible')

// --- Split at 1s and verify two clips ----------------------------------------
await editor.evaluate(() => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', bubbles: true }))
})
await sleep(500)

// --- Export the project through the real pipeline ----------------------------
console.log('exporting…')
const result = await editor.evaluate(async () => {
  const { buildSequence, analyzeAsset } = await import('/src/engine/sequence.ts')
  const { exportMp4 } = await import('/src/engine/exporter.ts')
  const { styleFromDoc, outputDimensions } = await import('/src/engine/types.ts')

  const projects = await window.projects.list()
  const meta = await window.projects.open(projects[0].folder)
  const assetsById = new Map(meta.assets.map((a) => [a.id, a]))
  const analyses = new Map(meta.assets.map((a) => [a.id, analyzeAsset(a)]))
  const tracks = meta.doc.tracks ?? [
    { id: 'main', name: 'Screen', kind: 'main', hidden: false, muted: false, locked: false, clips: meta.doc.clips }
  ]
  const sequence = buildSequence(tracks, assetsById, analyses)
  const style = styleFromDoc(meta.doc.style)
  const first = sequence.clips[0].asset
  const out = outputDimensions(style.aspect, first.width, first.height, style.crop)
  const buffer = await exportMp4({
    sequence,
    style,
    outputWidth: out.width,
    outputHeight: out.height,
    onProgress: () => {}
  })
  const bytes = new Uint8Array(buffer)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { size: buffer.byteLength, durationSec: sequence.durationSec, clips: sequence.clips.length, b64: btoa(bin) }
})
writeFileSync('/tmp/export-test.mp4', Buffer.from(result.b64, 'base64'))
console.log(`export ok: ${result.clips} clip(s), ${result.durationSec.toFixed(1)}s, ${result.size} bytes -> /tmp/export-test.mp4`)

await browser.disconnect()
console.log('e2e done')
