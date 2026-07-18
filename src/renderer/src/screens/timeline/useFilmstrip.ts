import { useEffect, useState } from 'react'

export interface Thumb {
  /** Center time of the frame, seconds. */
  t: number
  /** Lossless thumbnail data URL. */
  url: string
}

const THUMB_HEIGHT = 48
const THUMB_SCALE = 2

/**
 * Generates a filmstrip of thumbnails from a recording by seeking an offscreen
 * <video> to evenly spaced times and snapshotting each frame. Thumbnails stream
 * in progressively and are regenerated when the recording changes.
 */
export function useFilmstrip(
  videoUrl: string,
  duration: number,
  count: number,
  videoWidth: number,
  videoHeight: number,
  /** Optional source-time window to sample (defaults to the whole video). */
  startSec = 0,
  endSec = duration
): Thumb[] {
  const [thumbs, setThumbs] = useState<Thumb[]>([])

  useEffect(() => {
    setThumbs([])
    if (!videoUrl || duration <= 0 || count <= 0 || endSec <= startSec) return
    let cancelled = false

    const aspect = videoWidth > 0 && videoHeight > 0 ? videoWidth / videoHeight : 16 / 9
    // Screen recordings contain lots of sharp text and one-pixel edges. A tiny,
    // low-quality JPEG makes those details look noisy when the tile is displayed
    // in the timeline, so capture at 2x and keep the frame lossless.
    const h = THUMB_HEIGHT * THUMB_SCALE
    const w = Math.max(1, Math.round(h * aspect))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
    }

    const video = document.createElement('video')
    video.src = videoUrl
    video.muted = true
    video.preload = 'auto'

    const span = endSec - startSec
    const times = Array.from({ length: count }, (_, i) => startSec + ((i + 0.5) * span) / count)

    const seek = (t: number): Promise<void> =>
      new Promise((resolve) => {
        const onSeeked = (): void => {
          video.removeEventListener('seeked', onSeeked)
          resolve()
        }
        video.addEventListener('seeked', onSeeked)
        video.currentTime = Math.min(Math.max(t, 0), Math.max(0, duration - 0.05))
      })

    const run = async (): Promise<void> => {
      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve()
        video.onerror = () => reject(new Error('filmstrip: video failed to load'))
      })
      const out: Thumb[] = []
      for (const t of times) {
        if (cancelled) return
        await seek(t)
        if (cancelled || !ctx) return
        ctx.drawImage(video, 0, 0, w, h)
        out.push({ t, url: canvas.toDataURL('image/png') })
        setThumbs([...out])
      }
    }

    run()
      .catch(() => {})
      .finally(() => {
        video.onloadeddata = null
        video.onerror = null
        video.removeAttribute('src')
        video.load()
      })

    return () => {
      cancelled = true
      video.onloadeddata = null
      video.onerror = null
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }, [videoUrl, duration, count, videoWidth, videoHeight, startSec, endSec])

  return thumbs
}
