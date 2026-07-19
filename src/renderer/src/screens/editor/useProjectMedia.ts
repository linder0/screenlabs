import {
  useCallback,
  useEffect,
  useRef,
  type Dispatch,
  type MutableRefObject,
  type RefObject,
  type SetStateAction
} from 'react'
import type { ClipDoc, LoadedAsset, MediaFolder, ProjectMeta, RecordingMeta, TrackDoc } from '@shared/types'
import { segmentsToRegions } from '@/engine/camera'
import { analyzeAsset } from '@/engine/sequence'
import type { StyleSettings } from '@/engine/types'
import { pathsFromFileList } from '@/util/files'
import type { MediaPool } from '@/util/useMediaPool'
import { probeAsset } from './probeAsset'
import { allClips, IMAGE_CLIP_SEC, mainOf, newClipId, toRef, type EditorDoc } from './model'

export interface ProjectMediaDeps {
  project: ProjectMeta
  assets: LoadedAsset[]
  mediaFolders: MediaFolder[]
  pool: MediaPool
  docRef: RefObject<EditorDoc>
  styleRef: RefObject<StyleSettings>
  dirtyRef: MutableRefObject<boolean>
  updateClips: (fn: (clips: ClipDoc[]) => ClipDoc[]) => void
  updateTracks: (fn: (tracks: TrackDoc[]) => TrackDoc[]) => void
  setAssets: Dispatch<SetStateAction<LoadedAsset[]>>
  setPlayingBoth: (playing: boolean) => void
  setSelectedClipIds: Dispatch<SetStateAction<string[]>>
  setFocusedAssetId: Dispatch<SetStateAction<string | null>>
  pasteClipsAtPlayhead: () => boolean
}

export interface ProjectMedia {
  importPaths: (paths: string[]) => Promise<void>
  /** Import media into the bin only (no main-track clip) and return the probed
   * assets, so the caller can place them as overlays itself. */
  importForOverlay: (paths: string[]) => Promise<LoadedAsset[]>
  renameAsset: (assetId: string, name: string) => void
  deleteAssets: (assetIds: string[]) => Promise<string[]>
}

/**
 * Media lifecycle for the open project: probe + import (paste, drop, clipboard,
 * notch-forwarded files), rename, delete (with a pre-flush so the main process
 * validates against current state), and appending finished recordings.
 */
export function useProjectMedia(deps: ProjectMediaDeps): ProjectMedia {
  const {
    project,
    assets,
    mediaFolders,
    pool,
    docRef,
    styleRef,
    dirtyRef,
    updateClips,
    updateTracks,
    setAssets,
    setPlayingBoth,
    setSelectedClipIds,
    setFocusedAssetId,
    pasteClipsAtPlayhead
  } = deps

  const addLoadedAssets = useCallback(
    async (loaded: LoadedAsset[], appendClips = true): Promise<LoadedAsset[]> => {
      const probed: LoadedAsset[] = []
      for (const a of loaded) {
        try {
          probed.push(await probeAsset(a))
        } catch (err) {
          console.error('probe failed', a.source, err)
        }
      }
      if (probed.length === 0) return []
      setAssets((prev) => [...prev, ...probed])
      if (appendClips) {
        const newClips = probed.map((a) => ({
          id: newClipId(),
          assetId: a.id,
          inSec: 0,
          outSec: a.durationSec > 0 ? a.durationSec : IMAGE_CLIP_SEC,
          volume: 1,
          zooms: [],
          seeded: true
        }))
        updateClips((cs) => [...cs, ...newClips])
      }
      return probed
    },
    [updateClips, setAssets]
  )

  const renameAsset = useCallback(
    (assetId: string, name: string): void => {
      const trimmed = name.trim()
      if (!trimmed) return
      setAssets((prev) => prev.map((a) => (a.id === assetId ? { ...a, name: trimmed } : a)))
    },
    [setAssets]
  )

  const deleteAssets = useCallback(
    async (assetIds: string[]): Promise<string[]> => {
      if (assetIds.length === 0) return []

      // Flush the latest renderer state first so the main process validates
      // against current assets, including media imported moments ago.
      const current = docRef.current
      await window.projects.save(project.folder, {
        ...project.doc,
        style: current.style as unknown as Record<string, unknown>,
        assets: assets.map(toRef),
        mediaFolders,
        tracks: current.tracks,
        clips: mainOf(current.tracks).clips
      })
      const result = await window.projects.deleteAssets(project.folder, assetIds)
      if (result.deletedIds.length === 0) return []

      const deleted = new Set(result.deletedIds)
      setPlayingBoth(false)
      for (const pooled of pool.all()) {
        if (!deleted.has(pooled.asset.id)) continue
        for (const element of [pooled.video, pooled.audio, pooled.mic, pooled.camera]) element?.pause()
      }
      setAssets((previous) => previous.filter((asset) => !deleted.has(asset.id)))
      updateTracks((previous) =>
        previous.map((track) => ({
          ...track,
          clips: track.clips.filter((clip) => !(clip.assetId != null && deleted.has(clip.assetId)))
        }))
      )
      setSelectedClipIds((current) =>
        current.filter((id) => {
          const clip = allClips(docRef.current.tracks).find((item) => item.id === id)
          return !(clip && clip.assetId != null && deleted.has(clip.assetId))
        })
      )
      setFocusedAssetId((currentId) => (currentId && deleted.has(currentId) ? null : currentId))
      dirtyRef.current = true
      return result.deletedIds
    },
    [
      assets,
      mediaFolders,
      pool,
      project,
      docRef,
      dirtyRef,
      updateTracks,
      setAssets,
      setPlayingBoth,
      setSelectedClipIds,
      setFocusedAssetId
    ]
  )

  const importPaths = useCallback(
    async (paths: string[]): Promise<void> => {
      const loaded = await window.projects.importFiles(project.folder, paths)
      await addLoadedAssets(loaded)
    },
    [project.folder, addLoadedAssets]
  )

  const importForOverlay = useCallback(
    async (paths: string[]): Promise<LoadedAsset[]> => {
      const loaded = await window.projects.importFiles(project.folder, paths)
      return addLoadedAssets(loaded, false)
    },
    [project.folder, addLoadedAssets]
  )

  const importClipboard = useCallback(async (): Promise<void> => {
    const loaded = await window.projects.importClipboard(project.folder)
    await addLoadedAssets(loaded)
  }, [project.folder, addLoadedAssets])

  const importPathsRef = useRef(importPaths)
  importPathsRef.current = importPaths
  const importClipboardRef = useRef(importClipboard)
  importClipboardRef.current = importClipboard
  const pasteClipsRef = useRef(pasteClipsAtPlayhead)
  pasteClipsRef.current = pasteClipsAtPlayhead

  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      // Copied timeline clips take precedence; copying anything else since
      // will have replaced the custom clipboard format, so this reads false.
      if (pasteClipsRef.current()) {
        e.preventDefault()
        return
      }
      const files = Array.from(e.clipboardData?.files ?? [])
      const paths = pathsFromFileList(files)
      if (paths.length > 0) {
        e.preventDefault()
        void importPathsRef.current(paths)
        return
      }
      void importClipboardRef.current()
    }
    window.addEventListener('paste', onPaste)
    const offGlobal = window.projects.onPasteMedia(() => void importClipboardRef.current())
    // Files dropped on the notch pill are forwarded here to import into the
    // open project (the notch has no access to this window's in-memory doc).
    const offNotchDrop = window.editorEvents.onImportFiles((paths) => {
      if (paths.length > 0) void importPathsRef.current(paths)
    })
    return () => {
      window.removeEventListener('paste', onPaste)
      offGlobal()
      offNotchDrop()
    }
  }, [])

  // A recording finished while this project is open: append it as a clip.
  useEffect(
    () =>
      window.editorEvents.onRecordingLoaded((meta) => {
        void (async () => {
          const asset = await window.projects.loadRecordingAsset(project.folder, (meta as RecordingMeta).folder)
          if (!asset) return
          setAssets((prev) => (prev.some((a) => a.source === asset.source) ? prev : [...prev, asset]))
          const analysis = analyzeAsset(asset)
          const zooms = analysis ? segmentsToRegions(analysis.segments, styleRef.current.zoomIntensity) : []
          updateClips((cs) => [
            ...cs,
            {
              id: newClipId(),
              assetId: asset.id,
              inSec: 0,
              outSec: asset.durationSec,
              volume: 1,
              zooms,
              seeded: true
            }
          ])
        })()
      }),
    [project.folder, updateClips, setAssets, styleRef]
  )

  return { importPaths, importForOverlay, renameAsset, deleteAssets }
}
