import {
  useCallback,
  useEffect,
  useMemo,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction
} from 'react'
import type { LoadedAsset, TrackDoc } from '@shared/types'
import {
  collectClips,
  planDuplicate,
  planPaste,
  type ClipClipboardPayload
} from '@/engine/clipboard'
import type { Sequence } from '@/engine/sequence'
import { isEditableTarget, newClipId, newTrackId, type EditorDoc } from './model'

export interface ClipClipboardDeps {
  assetsById: Map<string, LoadedAsset>
  docRef: RefObject<EditorDoc>
  selectedClipIdsRef: RefObject<string[]>
  sequenceRef: RefObject<Sequence>
  timeRef: MutableRefObject<number>
  updateTracks: (fn: (tracks: TrackDoc[]) => TrackDoc[]) => void
  setSelectedClipIds: Dispatch<SetStateAction<string[]>>
  removeSelectedClips: () => void
}

export interface ClipClipboard {
  /** Paste copied clips at the playhead. Returns false when the clipboard holds
   * no clip payload (so the caller can fall back to media import). */
  pasteClipsAtPlayhead: () => boolean
}

/**
 * Clip cut/copy/paste/duplicate. The placement/collision logic is pure and
 * lives in engine/clipboard.ts; these handlers feed it the live doc and id
 * factories, and route the Edit menu (which also covers native text fields).
 */
export function useClipClipboard(deps: ClipClipboardDeps): ClipClipboard {
  const {
    assetsById,
    docRef,
    selectedClipIdsRef,
    sequenceRef,
    timeRef,
    updateTracks,
    setSelectedClipIds,
    removeSelectedClips
  } = deps

  const clipboardEnv = useMemo(
    () => ({ kindOf: (assetId: string) => assetsById.get(assetId)?.kind, newClipId, newTrackId }),
    [assetsById]
  )

  /** Copy the selected clips onto the clipboard. Returns whether any copied. */
  const copySelectedClips = useCallback((): boolean => {
    const payload = collectClips(
      docRef.current.tracks,
      selectedClipIdsRef.current,
      (clipId) => sequenceRef.current.clipById(clipId)?.offsetSec ?? 0
    )
    if (!payload) return false
    window.clipClipboard.write(JSON.stringify(payload))
    return true
  }, [docRef, selectedClipIdsRef, sequenceRef])

  const cutSelectedClips = useCallback((): void => {
    if (copySelectedClips()) removeSelectedClips()
  }, [copySelectedClips, removeSelectedClips])

  const pasteClipsAtPlayhead = useCallback((): boolean => {
    const raw = window.clipClipboard.read()
    if (!raw) return false
    let payload: ClipClipboardPayload
    try {
      payload = JSON.parse(raw) as ClipClipboardPayload
    } catch {
      return false
    }
    const plan = planPaste(docRef.current.tracks, payload, timeRef.current, clipboardEnv)
    if (plan) {
      updateTracks(() => plan.tracks)
      setSelectedClipIds(plan.selectedIds)
    }
    return true
  }, [clipboardEnv, docRef, timeRef, updateTracks, setSelectedClipIds])

  const duplicateSelectedClips = useCallback((): void => {
    const plan = planDuplicate(docRef.current.tracks, selectedClipIdsRef.current, { newClipId })
    if (!plan) return
    updateTracks(() => plan.tracks)
    setSelectedClipIds(plan.selectedIds)
  }, [docRef, selectedClipIdsRef, updateTracks, setSelectedClipIds])

  /** Edit-menu Cut/Copy/Duplicate. Text fields (and live text selections) keep
   * native behavior, mirroring how undo/redo route through runHistoryAction. */
  const runClipboardAction = useCallback(
    (action: 'cut' | 'copy' | 'duplicate'): void => {
      const isTextEditor = isEditableTarget(document.activeElement)
      const selection = window.getSelection()
      const hasTextSelection = selection != null && !selection.isCollapsed
      if (action !== 'duplicate' && (isTextEditor || hasTextSelection)) {
        document.execCommand(action)
        return
      }
      if (isTextEditor) return
      if (action === 'copy') copySelectedClips()
      else if (action === 'cut') cutSelectedClips()
      else duplicateSelectedClips()
    },
    [copySelectedClips, cutSelectedClips, duplicateSelectedClips]
  )
  useEffect(() => window.editorEvents.onClipboardRequested(runClipboardAction), [runClipboardAction])

  return { pasteClipsAtPlayhead }
}
