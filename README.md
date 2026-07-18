# Screen Studio Dupe

An opinionated cinematography engine for UI — a Screen Studio-style recorder that grew into a
multi-clip **video IDE**.

Record your screen and the app procedurally generates the cinematography afterwards:
automatic zooms toward where you click, a smoothed synthetic cursor with click ripples,
and a styled "card" framing (gradient background, padding, rounded corners, shadow).
Everything stays editable until export; nothing is baked into pixels until you render the MP4.

Recordings live inside **projects**: stitch multiple recordings, pasted images, and imported
videos on one timeline — split, trim, reorder, per-clip zooms and volume — then export a single
MP4 with mixed AAC audio.

## Architecture

```
Floating recorder widget (borderless always-on-top window)
    -> Display / Window / Area capture, mic + webcam companion tracks, countdown
Swift sidecar (ScreenCaptureKit + CGEventTap)
    -> screen.mp4 (cursor hidden, faststart) + events.jsonl (moves, clicks, keys)
Electron main
    -> project store (project.json: assets + clips + style), media:// protocol,
      clipboard/file media import, OpenAI proxy (Whisper + chat)
Renderer engines (TypeScript, all late-bound)
    event analyzer  -> attention segments (click clustering, typing extension)
    camera planner  -> deterministic eased camera path per clip
    cursor engine   -> zero-lag smoothed path, vector cursor, click ripples
    sequence        -> global timeline: evaluate(t) resolves clip -> camera/cursor
    edits           -> pure clip ops: split, cut range, trim, reorder
    compositor      -> background -> shadow -> card -> video -> cursor -> webcam bubble
    exporter        -> WebCodecs H.264 + AAC + mp4-muxer, same evaluation as preview
```

The compositor never decides anything: every frame it draws `evaluate(t)` — a fully
described scene computed from the project document, the event logs, and the current settings.

## Feature highlights

- **Multi-clip projects** — every recording opens as a project; record again to append a clip.
  Split (`S`), trim clip edges, drag to reorder, delete, per-clip volume.
- **Supapaste for media** — paste (`⌘V`) or drop any video/image into the editor and it lands in
  the project instantly; `⌘⇧V` grabs clipboard media from anywhere, even when the app isn't
  focused. The media shelf keeps every asset one drag away from the timeline.
- **Mic + webcam** — enable in the recorder widget; the webcam composites as a floating bubble
  (position/size in the Camera tab), the mic mixes into preview and export.
- **AI layer** — Whisper transcription synced to the timeline (click to seek, cut a sentence to
  cut the video), local silence removal, and a chat agent that edits the project ("zoom in on
  the top right from 5s to 9s", "cut the first 3 seconds"). Bring your own OpenAI key
  (`OPENAI_API_KEY` or paste it in the AI tab).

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
**Accessibility** permission (needed for click/keystroke events). Microphone/camera prompts
appear only if you enable those tracks in the widget.

## Usage

1. `⌘N` opens the floating recorder widget. Pick Display / Window / Area, optionally toggle
   camera, microphone, and system audio.
2. Record. Stop with the widget or `⌘⇧2`. The editor opens the recording as a project — or, if a
   project is already open, appends it as a new clip.
3. Edit: tweak style in the inspector tabs, adjust zooms on the zoom lane, split/trim/reorder
   clips, paste in extra media, let the AI tidy the cut.
4. Export MP4 (`⌘E`). Preview and export share the exact same scene evaluation.

## Packaging a downloadable app

```bash
npm run dist        # builds sidecar + app, outputs release/mac-arm64/Screen Studio Dupe.app
npm run dist:dmg    # same, packaged as a .dmg
```

The Swift sidecar is bundled as an extra resource and located at runtime via
`process.resourcesPath` when packaged. Projects are portable, self-contained
packages under `~/Movies/Screen Studio Dupe/Projects/*.ssdupe/`:

```text
project.json
media/recordings/       # screen, mic/camera, and input telemetry
media/imported/         # copied images and videos
metadata/               # transcripts
generated/posters/      # disposable derived media
```

Managed assets use package-relative paths. Version-1 projects from Application
Support are copied into this layout automatically; their original folders are
left untouched as migration backups.

## Development

```bash
npm run typecheck              # main + renderer type checking
npm test                       # DOM-free engine checks (analyzer, camera, sequence, edits)
# Drive the running app over CDP:
#   npx electron-vite dev -- --remote-debugging-port=9222
#   node scripts/e2e.mjs           # open project -> export pipeline
#   node scripts/e2e-editing.mjs   # split/undo/delete/paste (put an image on the clipboard first)
#   node scripts/e2e-record.mjs    # record via widget -> appends clip to open project
```
