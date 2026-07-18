// Isolated record-into-project smoke test against `npm run dev:e2e`: drive the
// hidden widget and verify a synthetic recording lands as a new clip.
import puppeteer from 'puppeteer-core'

const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pages = () => browser.pages()

const editor = (await pages()).find((p) => /^http:\/\/(localhost|127\.0\.0\.1):\d+\/?$/.test(p.url()))
if (!editor) throw new Error('editor window not found')
if (!(await editor.evaluate(() => window.recorder.isolated))) {
  throw new Error('refusing to record the real desktop; start the app with `npm run dev:e2e`')
}

const clipCount = () =>
  editor.evaluate(
    () => document.querySelectorAll('[data-track-layout="ripple"] > [data-clip-id]').length
  )

const before = await clipCount()
console.log('clips before recording:', before)

// Summon the widget and start a display recording.
await editor.evaluate(() => window.recorder.newRecording())
await sleep(2500)
const widget = (await pages()).find((p) => p.url().includes('#widget'))
if (!widget) throw new Error('recorder widget not found')

await widget.waitForSelector('button[title="Start recording"]', { timeout: 10000 })
await widget.click('button[title="Start recording"]')
console.log('countdown…')
await widget.waitForSelector('button[aria-label="Stop recording"]', { timeout: 15000 })
console.log('recording 3s…')
await sleep(3000)
await widget.click('button[aria-label="Stop recording"]')
console.log('stopped; waiting for editor to append clip…')
await editor.waitForFunction(
  (expected) =>
    document.querySelectorAll('[data-track-layout="ripple"] > [data-clip-id]').length === expected,
  { timeout: 15000 },
  before + 1
)

const after = await clipCount()
console.log('clips after recording:', after)
if (after !== before + 1) throw new Error(`expected ${before + 1} clips, got ${after}`)

await browser.disconnect()
console.log('record e2e done')
