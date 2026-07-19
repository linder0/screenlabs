import { useCallback, useEffect, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react'
import type { SourceCrop } from '@shared/types'
import type { Sequence } from '@/engine/sequence'
import { FRAME_STEP_SEC, isEditableTarget } from './model'

export interface EditorHotkeysDeps {
  undo: () => void
  redo: () => void
  togglePlay: () => void
  splitAtPlayhead: () => void
  removeSelectedClips: () => void
  stepTo: (t: number) => void
  seekToEdge: (dir: 1 | -1) => void
  setPlayingBoth: (playing: boolean) => void
  setPreviewFullscreen: Dispatch<SetStateAction<boolean>>
  setScreenCropMode: Dispatch<SetStateAction<boolean>>
  setCropModeClipId: Dispatch<SetStateAction<string | null>>
  setPreviewCursor: Dispatch<SetStateAction<string>>
  previewFullscreenRef: RefObject<boolean>
  previewModeRef: RefObject<'project' | 'file'>
  screenCropModeRef: RefObject<boolean>
  cropModeClipIdRef: RefObject<string | null>
  selectedZoomIdRef: RefObject<string | null>
  sequenceRef: RefObject<Sequence>
  timeRef: MutableRefObject<number>
  playingRef: RefObject<boolean>
  screenCropDraftRef: MutableRefObject<SourceCrop | null>
  dirtyRef: MutableRefObject<boolean>
}

/**
 * Global editor keyboard shortcuts plus the menu-driven undo/redo routing.
 * Both defer to native text editing when a field is focused (via
 * isEditableTarget). No return value — this hook only wires up subscriptions.
 */
export function useEditorHotkeys(deps: EditorHotkeysDeps): void {
  const {
    undo,
    redo,
    togglePlay,
    splitAtPlayhead,
    removeSelectedClips,
    stepTo,
    seekToEdge,
    setPlayingBoth,
    setPreviewFullscreen,
    setScreenCropMode,
    setCropModeClipId,
    setPreviewCursor,
    previewFullscreenRef,
    previewModeRef,
    screenCropModeRef,
    cropModeClipIdRef,
    selectedZoomIdRef,
    sequenceRef,
    timeRef,
    playingRef,
    screenCropDraftRef,
    dirtyRef
  } = deps

  const runHistoryAction = useCallback(
    (action: 'undo' | 'redo'): void => {
      if (isEditableTarget(document.activeElement)) {
        document.execCommand(action)
        return
      }
      if (action === 'undo') undo()
      else redo()
    },
    [undo, redo]
  )
  useEffect(() => window.editorEvents.onHistoryRequested(runHistoryAction), [runHistoryAction])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'Escape' && previewFullscreenRef.current) {
        e.preventDefault()
        setPreviewFullscreen(false)
        return
      }
      if (previewModeRef.current === 'file') return
      if (e.key === 'Escape' && screenCropModeRef.current) {
        e.preventDefault()
        screenCropDraftRef.current = null
        setScreenCropMode(false)
        setPreviewCursor('default')
        dirtyRef.current = true
      } else if (e.key === 'Escape' && cropModeClipIdRef.current) {
        e.preventDefault()
        setCropModeClipId(null)
        dirtyRef.current = true
      } else if (e.code === 'Space') {
        e.preventDefault()
        // A focused button (transport, zoom, split…) also activates on Space,
        // firing its own click — that second toggle would cancel this one out
        // into a no-op. Drop its focus so only playback toggles.
        const active = document.activeElement
        if (active instanceof HTMLElement && active.tagName === 'BUTTON') active.blur()
        togglePlay()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        runHistoryAction(e.shiftKey ? 'redo' : 'undo')
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        runHistoryAction('redo')
      } else if (e.key.toLowerCase() === 's' && !e.metaKey && !e.ctrlKey) {
        splitAtPlayhead()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !selectedZoomIdRef.current) {
        removeSelectedClips()
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        const dir = e.key === 'ArrowRight' ? 1 : -1
        // ⌘←/→ jump to the timeline ends; ⇧ steps a full second; plain arrows
        // step one frame.
        if (e.metaKey || e.ctrlKey) stepTo(dir < 0 ? 0 : sequenceRef.current.durationSec)
        else stepTo(timeRef.current + dir * (e.shiftKey ? 1 : FRAME_STEP_SEC))
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        // Previous/next edit point (clip or overlay edge), as in the big NLEs.
        e.preventDefault()
        if (playingRef.current) setPlayingBoth(false)
        seekToEdge(e.key === 'ArrowDown' ? 1 : -1)
      } else if (e.key === 'Home') {
        e.preventDefault()
        stepTo(0)
      } else if (e.key === 'End') {
        e.preventDefault()
        stepTo(sequenceRef.current.durationSec)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay, runHistoryAction, splitAtPlayhead, removeSelectedClips, stepTo, seekToEdge, setPlayingBoth])
}
