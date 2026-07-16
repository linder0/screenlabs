import { ArrayBufferTarget, Muxer } from 'mp4-muxer'
import { drawScene } from './compositor'
import type { Project } from './scene'
import type { StyleSettings } from './types'

// Match the 60fps capture so zoom/pan motion stays buttery like Screen Studio.
const FPS = 60

export interface ExportOptions {
  project: Project
  style: StyleSettings
  videoUrl: string
  /** Output pixel dimensions (from the chosen aspect ratio). */
  outputWidth: number
  outputHeight: number
  onProgress(fraction: number): void
}

/**
 * Renders the project frame-by-frame (seek -> evaluate -> draw -> encode) and
 * muxes to MP4 entirely in the renderer. Deterministic: uses the exact same
 * scene evaluation as the live preview.
 */
export async function exportMp4({
  project,
  style,
  videoUrl,
  outputWidth,
  outputHeight,
  onProgress
}: ExportOptions): Promise<ArrayBuffer> {
  const video = document.createElement('video')
  video.src = videoUrl
  video.muted = true
  video.preload = 'auto'
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve()
    video.onerror = () => reject(new Error('Failed to load recording for export'))
  })

  let width = Math.max(2, Math.round(outputWidth / 2) * 2)
  let height = Math.max(2, Math.round(outputHeight / 2) * 2)
  let config = await pickEncoderConfig(width, height)
  if (!config) {
    // Fall back to half resolution if the encoder rejects full size.
    width = Math.floor(width / 2 / 2) * 2
    height = Math.floor(height / 2 / 2) * 2
    config = await pickEncoderConfig(width, height)
    if (!config) throw new Error('No supported H.264 encoder configuration found')
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('Could not create export canvas context')

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width, height },
    fastStart: 'in-memory'
  })

  let encodeError: Error | null = null
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      encodeError = e instanceof Error ? e : new Error(String(e))
    }
  })
  encoder.configure(config)

  const totalFrames = Math.max(1, Math.round(project.durationSec * FPS))
  const frameDurationUs = 1_000_000 / FPS

  for (let i = 0; i < totalFrames; i++) {
    if (encodeError) throw encodeError
    const t = i / FPS
    await seekTo(video, Math.min(t, Math.max(0, project.durationSec - 0.05)))

    drawScene(ctx, video, project.evaluate(t), style, width, height, project.videoWidth, project.videoHeight)

    const frame = new VideoFrame(canvas, {
      timestamp: Math.round(i * frameDurationUs),
      duration: Math.round(frameDurationUs)
    })
    encoder.encode(frame, { keyFrame: i % 120 === 0 })
    frame.close()

    // Backpressure: don't let the encode queue run away from us.
    while (encoder.encodeQueueSize > 6) {
      await new Promise((r) => setTimeout(r, 5))
    }
    onProgress((i + 1) / totalFrames)
  }

  await encoder.flush()
  encoder.close()
  if (encodeError) throw encodeError
  muxer.finalize()

  video.removeAttribute('src')
  video.load()
  return (muxer.target as ArrayBufferTarget).buffer
}

async function pickEncoderConfig(width: number, height: number): Promise<VideoEncoderConfig | null> {
  // High profile, level chosen generously; try hardware first.
  const codec = 'avc1.640033'
  // Bits-per-pixel-per-frame model so the target scales with both resolution and
  // frame rate. ~0.10 bpp is visually near-transparent for screen content;
  // clamped to a sane floor/ceiling. (1080p60 ≈ 12.4 Mbps, 1440p60 ≈ 22 Mbps.)
  const bitrate = Math.round(
    Math.min(80_000_000, Math.max(12_000_000, width * height * FPS * 0.1))
  )
  for (const acceleration of ['prefer-hardware', 'prefer-software'] as const) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: FPS,
      hardwareAcceleration: acceleration,
      latencyMode: 'quality'
    }
    try {
      const support = await VideoEncoder.isConfigSupported(config)
      if (support.supported) return config
    } catch {
      // Try the next option.
    }
  }
  return null
}

function seekTo(video: HTMLVideoElement, t: number): Promise<void> {
  if (Math.abs(video.currentTime - t) < 0.0005 && video.readyState >= 2) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const onSeeked = (): void => {
      video.removeEventListener('seeked', onSeeked)
      resolve()
    }
    video.addEventListener('seeked', onSeeked)
    video.currentTime = t
  })
}
