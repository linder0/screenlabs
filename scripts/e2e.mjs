// End-to-end drive of the running dev app via CDP.
// Start dev with: npx electron-vite dev -- --remote-debugging-port=9222
// Then: node scripts/e2e.mjs
import { readdirSync, statSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import puppeteer from 'puppeteer-core'

const recordingsRoot = join(homedir(), 'Library/Application Support/screen-studio-dupe/recordings')
const newestRecordingDir = () =>
  readdirSync(recordingsRoot)
    .map((n) => join(recordingsRoot, n))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]

const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null })
const pages = () => browser.pages()

// --- Drive the floating recorder widget -------------------------------------
const widget = (await pages()).find((p) => p.url().includes('#widget'))
if (!widget) throw new Error('recorder widget not found (press New Recording first)')

const label = await widget.evaluate(() => document.querySelector('.w-target')?.textContent)
console.log('default target:', JSON.stringify(label))

await widget.evaluate(() => [...document.querySelectorAll('.w-mode')].find((b) => b.textContent.includes('Window'))?.click())
await new Promise((r) => setTimeout(r, 1200))
console.log('window list items:', await widget.evaluate(() => document.querySelectorAll('.w-list-item').length))

await widget.evaluate(() => [...document.querySelectorAll('.w-mode')].find((b) => b.textContent.includes('Display'))?.click())
await new Promise((r) => setTimeout(r, 300))
console.log('recording via widget...')
await widget.evaluate(() => document.querySelector('.w-record')?.click())
await new Promise((r) => setTimeout(r, 3000))
await new Promise((r) => setTimeout(r, 3000))
await widget.evaluate(() => document.querySelector('.rec-btn.stop')?.click())
await new Promise((r) => setTimeout(r, 3000))

// --- Verify the editor received the recording -------------------------------
const editor = (await pages()).find((p) => p.url().endsWith('5173/'))
await editor.bringToFront()
await new Promise((r) => setTimeout(r, 1500))
const editorState = await editor.evaluate(() => ({
  hasCanvas: !!document.querySelector('canvas.preview-canvas'),
  metaNote: document.querySelector('.meta-note')?.textContent ?? null
}))
console.log('editor:', JSON.stringify(editorState))

// --- Run the export pipeline in-page against the fresh recording ------------
const dir = newestRecordingDir()
console.log('exporting', dir)
const result = await editor.evaluate(async (folder) => {
  const { analyzeRecording, buildProject } = await import('/src/engine/scene.ts')
  const { segmentsToRegions } = await import('/src/engine/camera.ts')
  const { exportMp4 } = await import('/src/engine/exporter.ts')
  const { DEFAULT_STYLE } = await import('/src/engine/types.ts')
  const res = await fetch('media://' + encodeURI(folder + '/events.jsonl'))
  const events = (await res.text()).split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))
  const meta = events.find((e) => e.type === 'meta')
  const analysis = analyzeRecording(events, 5, meta.videoWidth, meta.videoHeight)
  const project = buildProject(analysis, segmentsToRegions(analysis.segments, 0.6))
  const buffer = await exportMp4({
    project,
    style: DEFAULT_STYLE,
    videoUrl: 'media://' + encodeURI(folder + '/screen.mp4'),
    onProgress: () => {}
  })
  const bytes = new Uint8Array(buffer)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { size: buffer.byteLength, b64: btoa(bin) }
}, dir)
writeFileSync('/tmp/export-test.mp4', Buffer.from(result.b64, 'base64'))
console.log(`export ok: ${result.size} bytes -> /tmp/export-test.mp4`)

await browser.disconnect()
console.log('e2e done')
