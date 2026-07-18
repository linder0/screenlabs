import type { AssetKind } from '@shared/types'

/**
 * Poster (static thumbnail) generation. Every <video> element mounted for a
 * thumbnail opens another demuxer; with dozens of recordings on the home
 * screen the media pipeline exhausts and *new* loads start failing with
 * PIPELINE_ERROR_READ. Posters are generated once — through a serial queue so
 * only one decoder is ever open for thumbnailing — then served as plain images.
 */

const POSTER_WIDTH = 480

let chain: Promise<unknown> = Promise.resolve()
const inFlight = new Map<string, Promise<string | null>>()

export interface PosterSource {
  id?: string
  kind: AssetKind
  /** Recording folder or media file path (what the main process keys posters on). */
  source: string
  projectFolder?: string
  /** media:// URL of the video to thumbnail. */
  videoUrl: string
}

/** Generate (or reuse) a poster for a video source; resolves to a media:// URL. */
export function ensurePoster({ id, kind, source, projectFolder, videoUrl }: PosterSource): Promise<string | null> {
  const key = id && projectFolder ? `${projectFolder}:${id}` : source
  const existing = inFlight.get(key)
  if (existing) return existing
  const task = chain
    .then(() =>
      capturePoster(videoUrl).then((data) =>
        data ? window.projects.savePoster({ id, kind, source, projectFolder }, data) : null
      )
    )
    .catch(() => null)
  chain = task
  inFlight.set(key, task)
  return task
}

/** Decode one frame of the video and encode it as a JPEG. */
function capturePoster(videoUrl: string): Promise<ArrayBuffer | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video')
    video.src = videoUrl
    video.muted = true
    video.preload = 'auto'
    const cleanup = (): void => {
      video.onloadeddata = null
      video.onseeked = null
      video.onerror = null
      video.removeAttribute('src')
      video.load()
    }
    const fail = (): void => {
      cleanup()
      resolve(null)
    }
    const timer = setTimeout(fail, 15000)
    const snap = (): void => {
      clearTimeout(timer)
      const w = Math.min(POSTER_WIDTH, video.videoWidth || POSTER_WIDTH)
      const h = Math.round((w * (video.videoHeight || 9)) / (video.videoWidth || 16))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = Math.max(1, h)
      const ctx = canvas.getContext('2d')
      if (!ctx) return fail()
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      canvas.toBlob(
        (blob) => {
          cleanup()
          if (!blob) return resolve(null)
          void blob.arrayBuffer().then(resolve)
        },
        'image/jpeg',
        0.75
      )
    }
    video.onerror = () => {
      clearTimeout(timer)
      fail()
    }
    video.onloadeddata = () => {
      // A frame slightly in gives a more representative thumbnail than frame 0.
      const t = Math.min(1, (video.duration || 0) * 0.25)
      if (t > 0.05) {
        video.onseeked = snap
        video.currentTime = t
      } else {
        snap()
      }
    }
  })
}
