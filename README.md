# Screen Studio Dupe

An opinionated cinematography engine for UI — a vertical-slice clone of Screen Studio.

Record your screen, and the app procedurally generates the cinematography afterwards:
automatic zooms toward where you click, a smoothed synthetic cursor with click ripples,
and a styled "card" framing (gradient background, padding, rounded corners, shadow).
Everything stays editable until export; nothing is baked into pixels until you render the MP4.

## Architecture

```
Floating recorder widget (borderless always-on-top window)
    -> Display / Window / Area capture modes, 3-2-1 countdown, live recording control
Swift sidecar (ScreenCaptureKit + CGEventTap)
    -> screen.mp4 (cursor hidden, faststart) + events.jsonl (moves, clicks, keys)
    -> capture modes: display | area (sourceRect crop) | window (desktop-independent)
    -> excludes the recorder widget itself from the capture
Electron main
    -> orchestrates 3 windows (editor, floating widget, area overlay) + native menu bar
    -> spawns sidecar, serves video over media:// with range support
Renderer engines (TypeScript, all late-bound)
    event analyzer  -> attention segments (click clustering, typing extension)
    camera planner  -> deterministic eased camera path, pure function of time
    cursor engine   -> zero-lag smoothed path, vector cursor, click ripples
    compositor      -> background -> shadow -> rounded card -> video -> cursor
    exporter        -> WebCodecs H.264 + mp4-muxer, same evaluation as preview
```

The compositor never decides anything: every frame it draws `evaluate(t)` — a fully
described scene computed from the recording, the event log, and the current settings.

## Requirements

- macOS 13+ (ScreenCaptureKit), Xcode command line tools (`swiftc`)
- Node 20+

## Setup

```bash
npm install
npm run build:sidecar   # compiles sidecar/capture.swift -> sidecar/capture
npm run dev
```

On first recording, macOS will ask for **Screen Recording** permission (required) and
**Accessibility** permission (needed for click/keystroke events; without it only cursor
position is captured). Grant them to the app that launched the process (e.g. your terminal).

## Usage

1. On launch a floating recorder widget appears. Choose a capture mode:
   - **Display** — whole screen (picks a display if you have more than one)
   - **Window** — pick a specific app window
   - **Area** — drag to select a region
   - (Device / camera / mic / system audio are shown but not yet implemented)
2. Hit the red record button. After a 3-2-1 countdown, capture begins and the widget
   becomes a compact recording control (timer + stop + discard). The widget excludes
   itself from the recording.
3. Stop with the widget's stop button or `Cmd+Shift+2` from anywhere. The editor opens
   with your recording.
4. Tweak background, padding, corner radius, shadow, zoom intensity, and cursor size —
   the auto-zooms re-plan live as you drag the sliders.
5. Export MP4 (full capture resolution, 30 fps). `Cmd+E` or the Export menu also works.
6. **New Recording** (`Cmd+N` or the Record menu) brings the widget back.

## Packaging a downloadable app

```bash
npm run dist        # builds sidecar + app, outputs release/mac-arm64/Screen Studio Dupe.app
npm run dist:dmg    # same, packaged as a .dmg
```

The Swift sidecar is bundled as an extra resource (`Contents/Resources/sidecar/capture`)
and located at runtime via `process.resourcesPath` when packaged. Recordings are stored in
`~/Library/Application Support/screen-studio-dupe/recordings/` (one folder per recording,
`screen.mp4` + `events.jsonl`) and persist across launches.

The build is unsigned for distribution (signed with a local dev cert if present). To open an
unsigned copy on another Mac, right-click the app and choose Open. Iterating and packaging are
independent: keep developing with `npm run dev`, and re-run `npm run dist` whenever you want to
refresh the standalone app — the packaged `.app` is a point-in-time snapshot of the built code.

## Development

```bash
npm run typecheck              # main + renderer type checking
npx tsx scripts/engine-test.ts # DOM-free engine sanity checks
# Drive the running app over CDP (record via widget -> editor -> export):
#   npx electron-vite dev -- --remote-debugging-port=9222
#   node scripts/e2e.mjs
```
