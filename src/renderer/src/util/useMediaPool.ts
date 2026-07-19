import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LoadedAsset } from '@shared/types'

/**
 * One media element per asset (plus mic/camera companions for recordings),
 * kept alive across clip switches so multi-clip playback can hop between
 * sources without reloading.
 */
export interface PooledAsset {
  asset: LoadedAsset
  /** Primary frame source: a video element or an image element. */
  video?: HTMLVideoElement
  image?: HTMLImageElement
  /** Primary audio source for audio-only assets (voiceovers). */
  audio?: HTMLAudioElement
  /** Companion microphone audio (recordings with mic.webm). */
  mic?: HTMLAudioElement
  /** Companion webcam video (recordings with camera.webm). */
  camera?: HTMLVideoElement
  /** Cancels a queued/in-flight primary load. */
  cancelLoad?: () => void
}

export interface MediaPool {
  /** assetId -> pooled media. Stable ref; contents mutate as assets load. */
  get(assetId: string): PooledAsset | undefined
  all(): Iterable<PooledAsset>
  /** Set of assetIds whose primary media is decodable. */
  readyIds: Set<string>
  /** Fatal load error, if any asset's media permanently failed. */
  error: string | null
  /** Bump to force failed media to reload. */
  retry(): void
}

const MAX_RETRIES = 6

// Chromium can report valid H.264 files as unsupported when several demuxers
// initialize together. Keep primary media startup serial; playback still keeps
// every successfully loaded element alive for instant clip switching.
let primaryLoadChain: Promise<void> = Promise.resolve()

function enqueuePrimaryLoad(task: () => Promise<void>): void {
  const next = primaryLoadChain.then(task, task)
  primaryLoadChain = next.catch(() => {})
}

export function useMediaPool(assets: LoadedAsset[], onFrameDirty: () => void): MediaPool {
  const poolRef = useRef(new Map<string, PooledAsset>())
  const [readyIds, setReadyIds] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const dirtyRef = useRef(onFrameDirty)
  dirtyRef.current = onFrameDirty

  useEffect(() => {
    const pool = poolRef.current
    const wanted = new Set(assets.map((a) => a.id))

    // Dispose media for assets that were removed.
    for (const [id, pooled] of pool) {
      if (!wanted.has(id)) {
        disposePooled(pooled)
        pool.delete(id)
        setReadyIds((prev) => {
          const next = new Set(prev)
          next.delete(id)
          return next
        })
      }
    }

    for (const asset of assets) {
      if (pool.has(asset.id)) continue
      const pooled: PooledAsset = { asset }
      pool.set(asset.id, pooled)

      const markReady = (): void => {
        setReadyIds((prev) => {
          if (prev.has(asset.id)) return prev
          const next = new Set(prev)
          next.add(asset.id)
          return next
        })
        dirtyRef.current()
      }

      if (asset.kind === 'image') {
        const img = new Image()
        let imgAttempts = 0
        img.src = asset.url
        img.onload = markReady
        img.onerror = () => {
          // Image loads can fail transiently right after a renderer reload;
          // retry with backoff like videos before surfacing an error.
          if (imgAttempts < MAX_RETRIES) {
            imgAttempts += 1
            setTimeout(() => {
              img.src = ''
              img.src = asset.url
            }, 300 * imgAttempts)
            return
          }
          setError(`Could not load ${asset.name}.`)
        }
        pooled.image = img
        continue
      }

      if (asset.kind === 'audio') {
        const audio = new Audio()
        let audioAttempts = 0
        audio.preload = 'auto'
        audio.onloadeddata = markReady
        audio.onerror = () => {
          if (audioAttempts < MAX_RETRIES) {
            audioAttempts += 1
            setTimeout(() => {
              audio.src = ''
              audio.src = asset.url
              audio.load()
            }, 300 * audioAttempts)
            return
          }
          setError(`Could not load ${asset.name}.`)
        }
        audio.src = asset.url
        pooled.audio = audio
        continue
      }

      const video = document.createElement('video')
      video.preload = 'metadata'
      video.muted = true
      video.onseeked = () => dirtyRef.current()
      pooled.video = video

      enqueuePrimaryLoad(
        () =>
          new Promise<void>((resolve) => {
            let attempts = 0
            let settled = false
            let retryTimer: ReturnType<typeof setTimeout> | null = null
            const finish = (): void => {
              if (settled) return
              settled = true
              if (retryTimer) clearTimeout(retryTimer)
              pooled.cancelLoad = undefined
              resolve()
            }
            const active = (): boolean => pool.get(asset.id) === pooled
            pooled.cancelLoad = finish
            video.onloadeddata = () => {
              if (!active()) return finish()
              markReady()
              if (asset.micUrl) {
                const mic = new Audio(asset.micUrl)
                mic.preload = 'metadata'
                pooled.mic = mic
              }
              if (asset.cameraUrl) {
                const camera = document.createElement('video')
                camera.src = asset.cameraUrl
                camera.preload = 'metadata'
                camera.muted = true
                camera.onseeked = () => dirtyRef.current()
                pooled.camera = camera
              }
              finish()
            }
            video.onerror = () => {
              if (!active()) return finish()
              if (attempts < MAX_RETRIES) {
                attempts += 1
                retryTimer = setTimeout(() => {
                  if (!active()) return finish()
                  video.load()
                }, 500 * attempts)
                return
              }
              setError(`Could not open ${asset.name}. The media service may be busy — try again.`)
              finish()
            }
            if (!active()) return finish()
            video.src = asset.url
            video.load()
          })
      )
    }
  }, [assets, reloadKey])

  // Dispose everything on unmount.
  useEffect(() => {
    const pool = poolRef.current
    return () => {
      for (const pooled of pool.values()) disposePooled(pooled)
      pool.clear()
    }
  }, [])

  // Dev-only escape hatch for driving diagnostics over CDP.
  useEffect(() => {
    ;(window as unknown as { __pool?: Map<string, PooledAsset> }).__pool = poolRef.current
  }, [])

  const readyRef = useRef(readyIds)
  readyRef.current = readyIds
  const retry = useCallback((): void => {
    setError(null)
    // Drop failed entries so the effect recreates them.
    for (const [id, pooled] of poolRef.current) {
      if (!readyRef.current.has(id)) {
        disposePooled(pooled)
        poolRef.current.delete(id)
      }
    }
    setReloadKey((k) => k + 1)
  }, [])

  return useMemo(
    () => ({
      get: (id: string) => poolRef.current.get(id),
      all: () => poolRef.current.values(),
      readyIds,
      error,
      retry
    }),
    [readyIds, error, retry]
  )
}

function disposePooled(pooled: PooledAsset): void {
  pooled.cancelLoad?.()
  pooled.cancelLoad = undefined
  for (const el of [pooled.video, pooled.audio, pooled.mic, pooled.camera]) {
    if (!el) continue
    el.onerror = null
    el.pause()
    el.removeAttribute('src')
    el.load()
  }
  if (pooled.image) pooled.image.src = ''
}
