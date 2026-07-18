import { useEffect, useState } from 'react'
import type { OverlayBounds, WindowInfo } from '@shared/types'

/**
 * Full-screen overlay for window capture: hovering highlights the window under
 * the cursor and clicking records it. One overlay window exists per display;
 * window frames arrive from the sidecar in global screen coordinates, so each
 * overlay offsets them by its display's screen-space origin before hit-testing
 * and drawing.
 *
 * The origin is the display's bounds (from the main process, which knows which
 * display each overlay covers). The renderer's window.screenX is unreliable in
 * multi-monitor layouts — it can report 0 for an overlay whose display actually
 * starts at a non-zero global x, which drifted the highlight sideways.
 */
export default function WindowPickOverlay(): React.JSX.Element {
  const [windows, setWindows] = useState<WindowInfo[]>([])
  const [origin, setOrigin] = useState<OverlayBounds | null>(null)
  const [hovered, setHovered] = useState<WindowInfo | null>(null)

  useEffect(() => {
    window.overlay.getOverlayBounds().then(setOrigin)
  }, [])

  // Paint immediately from a one-shot query, then track live updates streamed
  // from the persistent sidecar so windows that move/open/close are hit-tested
  // correctly in near real time (a stale entry makes capture fail with
  // "window not found").
  useEffect(() => {
    let cancelled = false
    window.overlay.listPickableWindows().then((list) => {
      if (!cancelled) setWindows(list)
    })
    const off = window.overlay.onPickableWindows(setWindows)
    return () => {
      cancelled = true
      off()
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') window.overlay.submitWindow(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The sidecar lists windows front-to-back, so the first hit is the topmost.
  // Client coordinates are converted to global screen space before testing.
  const hitTest = (clientX: number, clientY: number): WindowInfo | null => {
    if (!origin) return null
    const x = origin.x + clientX
    const y = origin.y + clientY
    return (
      windows.find((w) => x >= w.x && x <= w.x + w.width && y >= w.y && y <= w.y + w.height) ?? null
    )
  }

  const DIM = 'absolute bg-black/40'

  // Global window frame -> this overlay's local (client) coordinates. May
  // extend past the viewport when the window overhangs the display edge; the
  // dim panels clamp so they never get negative sizes.
  const toLocal = (w: WindowInfo): { x: number; y: number; width: number; height: number } => ({
    x: w.x - (origin?.x ?? 0),
    y: w.y - (origin?.y ?? 0),
    width: w.width,
    height: w.height
  })

  // Pickable windows that intersect this overlay's display, for the outlines.
  const visible = origin
    ? windows.filter(
        (w) =>
          w.x < origin.x + origin.width &&
          w.x + w.width > origin.x &&
          w.y < origin.y + origin.height &&
          w.y + w.height > origin.y
      )
    : []

  const local = hovered && origin ? toLocal(hovered) : null

  return (
    <div
      className="fixed inset-0 cursor-pointer"
      onMouseMove={(e) => {
        const next = hitTest(e.clientX, e.clientY)
        // Avoid re-rendering when the topmost window under the cursor is
        // unchanged (keeps the highlight steady and cheap while moving within
        // one window).
        setHovered((prev) => (prev?.id === next?.id ? prev : next))
      }}
      onMouseLeave={() => setHovered(null)}
      onMouseDown={(e) => {
        if (e.button !== 0) {
          window.overlay.submitWindow(null)
          return
        }
        window.overlay.submitWindow(hitTest(e.clientX, e.clientY))
      }}
    >
      {hovered && local ? (
        <>
          {/* Dim everything except the hovered window with four panels. This is
              far cheaper to repaint per mousemove than a giant box-shadow, so
              the highlight tracks the cursor smoothly. */}
          <div className={DIM} style={{ left: 0, top: 0, width: '100%', height: Math.max(0, local.y) }} />
          <div
            className={DIM}
            style={{ left: 0, top: Math.max(0, local.y + local.height), width: '100%', bottom: 0 }}
          />
          <div
            className={DIM}
            style={{ left: 0, top: local.y, width: Math.max(0, local.x), height: local.height }}
          />
          <div
            className={DIM}
            style={{ left: Math.max(0, local.x + local.width), top: local.y, right: 0, height: local.height }}
          />
        </>
      ) : (
        <div className="absolute inset-0 bg-black/40">
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[10px] bg-black/55 px-[18px] py-2.5 text-[15px] text-white">
            Hover a window and click to record it · Esc to cancel
          </div>
        </div>
      )}
      {/* Faint outline on every pickable window so the user can see what's
          selectable before hovering. The hovered window gets the accent
          highlight below instead. */}
      {visible
        .filter((w) => w.id !== hovered?.id)
        .map((w) => {
          const l = toLocal(w)
          return (
            <div
              key={w.id}
              className="pointer-events-none absolute rounded-[8px] border border-white/30"
              style={{ left: l.x, top: l.y, width: l.width, height: l.height }}
            />
          )
        })}
      {hovered && local && (
        <div
          className="pointer-events-none absolute rounded-[8px] border-2 border-accent"
          style={{ left: local.x, top: local.y, width: local.width, height: local.height }}
        >
          <span className="absolute top-1/2 left-1/2 max-w-[85%] -translate-x-1/2 -translate-y-1/2 truncate rounded-lg bg-black/75 px-3.5 py-1.5 text-[14px] text-white">
            {hovered.app} — {hovered.title}
          </span>
        </div>
      )}
    </div>
  )
}
