import { useCallback, useEffect, useRef, useState } from 'react'
import { clamp, PREVIEW_MIN_COL_W, TIMELINE_MIN_HEIGHT } from './model'

export interface PanelLayout {
  mediaPanelWidth: number
  inspectorWidth: number
  timelineHeight: number
  startPanelResize: (panel: 'left' | 'right', e: React.PointerEvent<HTMLDivElement>) => void
  onPanelResizeMove: (e: React.PointerEvent<HTMLDivElement>) => void
  endPanelResize: (e: React.PointerEvent<HTMLDivElement>) => void
  startTimelineResize: (e: React.PointerEvent<HTMLDivElement>) => void
  onTimelineResizeMove: (e: React.PointerEvent<HTMLDivElement>) => void
  endTimelineResize: (e: React.PointerEvent<HTMLDivElement>) => void
}

/**
 * Owns the editor's resizable chrome: the two side panels and the timeline
 * height, plus the pointer-drag handlers and the window-resize clamps that keep
 * the preview column from collapsing. Pure layout state — no doc/playback
 * coupling — so it lifts cleanly out of the editor shell.
 */
export function usePanelLayout(): PanelLayout {
  const [mediaPanelWidth, setMediaPanelWidth] = useState(260)
  const mediaPanelWidthRef = useRef(mediaPanelWidth)
  mediaPanelWidthRef.current = mediaPanelWidth
  const [inspectorWidth, setInspectorWidth] = useState(420)
  const inspectorWidthRef = useRef(inspectorWidth)
  inspectorWidthRef.current = inspectorWidth
  const [timelineHeight, setTimelineHeight] = useState(220)

  // Both side panels are independently resizable. Pointer capture keeps the
  // drag active while crossing the preview canvas.
  const resizeRef = useRef<{ panel: 'left' | 'right'; startX: number; startW: number } | null>(null)
  const startPanelResize = useCallback(
    (panel: 'left' | 'right', e: React.PointerEvent<HTMLDivElement>): void => {
      e.preventDefault()
      resizeRef.current = {
        panel,
        startX: e.clientX,
        startW: panel === 'left' ? mediaPanelWidthRef.current : inspectorWidthRef.current
      }
      e.currentTarget.setPointerCapture(e.pointerId)
      document.body.style.userSelect = 'none'
      document.body.style.cursor = 'col-resize'
    },
    []
  )
  const onPanelResizeMove = useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    const r = resizeRef.current
    if (!r) return
    const delta = e.clientX - r.startX
    // Neither panel may push the preview column below its minimum width.
    const budget = window.innerWidth - PREVIEW_MIN_COL_W
    if (r.panel === 'left') {
      setMediaPanelWidth(clamp(r.startW + delta, 220, Math.min(440, budget - inspectorWidthRef.current)))
    } else {
      setInspectorWidth(clamp(r.startW - delta, 320, Math.min(720, budget - mediaPanelWidthRef.current)))
    }
  }, [])
  const endPanelResize = useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    if (!resizeRef.current) return
    resizeRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // Capture may already be gone; ignore.
    }
    document.body.style.userSelect = ''
    document.body.style.cursor = ''
  }, [])

  // When the window shrinks, squeeze the side panels back down so the preview
  // column never collapses and the toolbar/canvas never overlap the panels.
  useEffect(() => {
    const fit = (): void => {
      const budget = window.innerWidth - PREVIEW_MIN_COL_W
      setInspectorWidth((w) => clamp(w, 320, Math.max(320, budget - mediaPanelWidthRef.current)))
      setMediaPanelWidth((w) => clamp(w, 220, Math.max(220, budget - inspectorWidthRef.current)))
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  const timelineResizeRef = useRef<{ startY: number; startH: number } | null>(null)
  const startTimelineResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      e.preventDefault()
      timelineResizeRef.current = { startY: e.clientY, startH: timelineHeight }
      e.currentTarget.setPointerCapture(e.pointerId)
      document.body.style.userSelect = 'none'
      document.body.style.cursor = 'row-resize'
    },
    [timelineHeight]
  )
  const onTimelineResizeMove = useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    const r = timelineResizeRef.current
    if (!r) return
    // Let the timeline grow as tall as the user wants (up to leaving the preview
    // a usable strip); extra height past the tracks is just empty lane space.
    const maxHeight = Math.max(TIMELINE_MIN_HEIGHT, window.innerHeight - 220)
    setTimelineHeight(clamp(r.startH + (r.startY - e.clientY), TIMELINE_MIN_HEIGHT, maxHeight))
  }, [])
  const endTimelineResize = useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    if (!timelineResizeRef.current) return
    timelineResizeRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // Capture may already be gone; ignore.
    }
    document.body.style.userSelect = ''
    document.body.style.cursor = ''
  }, [])

  // Keep the timeline within the viewport as the window shrinks, but otherwise
  // leave the user's chosen height alone (they can drag it as tall as they like).
  useEffect(() => {
    const clampToViewport = (): void => {
      const maxHeight = Math.max(TIMELINE_MIN_HEIGHT, window.innerHeight - 220)
      setTimelineHeight((current) => Math.min(current, maxHeight))
    }
    clampToViewport()
    window.addEventListener('resize', clampToViewport)
    return () => window.removeEventListener('resize', clampToViewport)
  }, [])

  return {
    mediaPanelWidth,
    inspectorWidth,
    timelineHeight,
    startPanelResize,
    onPanelResizeMove,
    endPanelResize,
    startTimelineResize,
    onTimelineResizeMove,
    endTimelineResize
  }
}
