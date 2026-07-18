// Smoke test for the rebuilt recorder island: summon the widget, open each
// menu, and screenshot the states. Connects to a running app with CDP enabled.
import puppeteer from 'puppeteer-core'

const port = process.env.CDP_PORT ?? '9223'
const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const pages = () => browser.pages()

const editor = (await pages()).find((p) => !p.url().includes('#'))
if (!editor) throw new Error('editor window not found')
await editor.evaluate(() => window.recorder.newRecording())
await sleep(2500)

const widget = (await pages()).find((p) => p.url().includes('#widget'))
if (!widget) throw new Error('recorder widget not found')

const clickByTitle = (title) =>
  widget.evaluate((t) => {
    const el = document.querySelector(`button[title="${t}"]`)
    if (!el) throw new Error(`button not found: ${t}`)
    el.click()
  }, title)

const shot = async (name) => {
  await sleep(600)
  await widget.screenshot({ path: `/tmp/island-${name}.png`, omitBackground: false })
  const size = await widget.evaluate(() => ({ w: document.body.scrollWidth, h: document.body.scrollHeight }))
  console.log(name, JSON.stringify(size))
}

await shot('idle')

await clickByTitle('Record an iOS or iPadOS device')
await shot('device-menu')
await clickByTitle('Record an iOS or iPadOS device') // close

await clickByTitle('Choose a microphone')
await shot('mic-menu')
await clickByTitle('Choose a microphone')

await clickByTitle('Recording settings')
await shot('settings-menu')
// Drill into the countdown submenu.
await widget.evaluate(() => {
  const item = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Recording countdown'))
  if (!item) throw new Error('countdown item not found')
  item.click()
})
await shot('settings-countdown')
await clickByTitle('Recording settings')

await clickByTitle('Capture system audio')
await shot('sysaudio-on')

console.log('island smoke done')
await browser.disconnect()
