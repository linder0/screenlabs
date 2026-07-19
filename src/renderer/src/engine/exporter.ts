import { ArrayBufferTarget, Muxer } from 'mp4-muxer'
import { renderTimelineAudio } from './audio'
import { fillBackground } from './backgrounds'
import { drawOverlays, drawScene, type OverlayDraw } from './compositor'
import { overlayDraw, overlayMediaAsset, type MediaFrame } from './overlaySources'
import type { Sequence } from './sequence'
import type { StyleSettings } from './types'

// Match the 60fps capture so zoom/pan motion stays buttery like Screen Studio.
const FPS = 60
const AUDIO_SAMPLE_RATE = 48000
const AUDIO_CHANNELS = 2

export interface ExportOptions {
  sequence: Sequence
  style: StyleSettings
  /** Output pixel dimensions (from the chosen aspect ratio). */
  outputWidth: number
  outputHeight: number
  onProgress(fraction: number): void
}

interface LoadedMedia {
  el: HTMLVideoElement | HTMLImageElement
  isVideo: boolean
}

/**
 * Renders the sequence frame-by-frame (resolve clip -> seek -> evaluate ->
 * draw -> encode), mixes the timeline audio to an AAC track, and muxes to MP4
 * entirely in the renderer. Deterministic: same scene evaluation as preview.
 */
export async function exportMp4({
  sequence,
  style,
  outputWidth,
  outputHeight,
  onProgress
}: ExportOptions): Promise<ArrayBuffer> {
  if (sequence.durationSec <= 0) throw new Error('Nothing to export — the timeline is empty')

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

  // Mix the timeline audio up front (also validates whether we need a track).
  const audioBuffer = await renderTimelineAudio(sequence, style, {
    sampleRate: AUDIO_SAMPLE_RATE,
    numberOfChannels: AUDIO_CHANNELS
  }).catch(() => null)
  const audioSupported = audioBuffer ? await aacSupported() : false

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width, height },
    ...(audioBuffer && audioSupported
      ? { audio: { codec: 'aac', sampleRate: AUDIO_SAMPLE_RATE, numberOfChannels: AUDIO_CHANNELS } }
      : {}),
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

  // Media elements per asset, loaded lazily; also webcam companions. Loads
  // retry with backoff: the media service can fail transiently under load.
  const mediaCache = new Map<string, Promise<LoadedMedia>>()
  const loadMedia = (key: string, url: string, isVideo: boolean): Promise<LoadedMedia> => {
    let promise = mediaCache.get(key)
    if (!promise) {
      promise = new Promise<LoadedMedia>((resolve, reject) => {
        let attempts = 0
        const start = (): void => {
          if (isVideo) {
            const el = document.createElement('video')
            el.src = url
            el.muted = true
            el.preload = 'auto'
            el.onloadeddata = () => resolve({ el, isVideo: true })
            el.onerror = () => retry('Failed to load media for export')
          } else {
            const el = new Image()
            el.src = url
            el.onload = () => resolve({ el, isVideo: false })
            el.onerror = () => retry('Failed to load image for export')
          }
        }
        const retry = (message: string): void => {
          if (attempts < 3) {
            attempts += 1
            setTimeout(start, 400 * attempts)
          } else {
            reject(new Error(message))
          }
        }
        start()
      })
      mediaCache.set(key, promise)
    }
    return promise
  }

  const totalFrames = Math.max(1, Math.round(sequence.durationSec * FPS))
  const frameDurationUs = 1_000_000 / FPS

  for (let i = 0; i < totalFrames; i++) {
    if (encodeError) throw encodeError
    const t = Math.min(i / FPS, sequence.durationSec - 0.001)
    const hit = sequence.clipAt(t)

    // Overlay-track clips active at t, seeked to their own source time. The
    // per-medium draw mapping is shared with the preview via overlayDraw.
    const overlayDraws: OverlayDraw[] = []
    for (const { overlay, sourceT } of sequence.overlaysAt(t)) {
      const asset = overlayMediaAsset(overlay)
      let media: MediaFrame | null = null
      if (asset) {
        try {
          const loaded = await loadMedia(asset.id, asset.url, asset.kind !== 'image')
          if (loaded.isVideo) {
            await seekTo(loaded.el as HTMLVideoElement, Math.min(sourceT, Math.max(0, asset.durationSec - 0.05)))
          }
          media = { source: loaded.el, width: asset.width, height: asset.height }
        } catch {
          // Skip overlays whose media fails to load; the scene still renders.
          continue
        }
      }
      const draw = overlayDraw(overlay, media)
      if (draw) overlayDraws.push(draw)
    }

    if (hit && !sequence.mainHidden) {
      const { clip, sourceT, localT } = hit
      const asset = clip.asset

      const media = await loadMedia(asset.id, asset.url, asset.kind !== 'image')
      if (media.isVideo) {
        await seekTo(media.el as HTMLVideoElement, Math.min(sourceT, Math.max(0, asset.durationSec - 0.05)))
      }

      let webcam: { source: CanvasImageSource; sourceWidth: number; sourceHeight: number } | null = null
      if (style.webcamEnabled && asset.cameraUrl) {
        try {
          const cam = await loadMedia(`${asset.id}:camera`, asset.cameraUrl, true)
          const camEl = cam.el as HTMLVideoElement
          await seekTo(camEl, Math.min(sourceT, Math.max(0, (camEl.duration || sourceT + 1) - 0.05)))
          webcam = { source: camEl, sourceWidth: camEl.videoWidth, sourceHeight: camEl.videoHeight }
        } catch {
          webcam = null
        }
      }

      const frame = sequence.evaluate(clip.offsetSec + localT)
      drawScene(ctx, media.el, frame, style, width, height, asset.width, asset.height, webcam, overlayDraws)
    } else {
      // No main content at t (hidden track or overlays extending past its end).
      fillBackground(ctx, width, height, style.background)
      drawOverlays(ctx, overlayDraws, width, height)
    }

    const videoFrame = new VideoFrame(canvas, {
      timestamp: Math.round(i * frameDurationUs),
      duration: Math.round(frameDurationUs)
    })
    encoder.encode(videoFrame, { keyFrame: i % 120 === 0 })
    videoFrame.close()

    // Backpressure: don't let the encode queue run away from us.
    while (encoder.encodeQueueSize > 6) {
      await new Promise((r) => setTimeout(r, 5))
    }
    onProgress(((i + 1) / totalFrames) * (audioBuffer ? 0.95 : 1))
  }

  await encoder.flush()
  encoder.close()
  if (encodeError) throw encodeError

  if (audioBuffer && audioSupported) {
    await encodeAudio(audioBuffer, muxer)
    onProgress(1)
  }

  muxer.finalize()

  for (const promise of mediaCache.values()) {
    void promise.then((m) => {
      if (m.isVideo) {
        m.el.removeAttribute('src')
        ;(m.el as HTMLVideoElement).load()
      }
    })
  }
  return (muxer.target as ArrayBufferTarget).buffer
}

async function aacSupported(): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined') return false
  try {
    const support = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate: AUDIO_SAMPLE_RATE,
      numberOfChannels: AUDIO_CHANNELS,
      bitrate: 128_000
    })
    return support.supported === true
  } catch {
    return false
  }
}

/** Encode the mixed timeline audio buffer as AAC and add it to the muxer. */
async function encodeAudio(buffer: AudioBuffer, muxer: Muxer<ArrayBufferTarget>): Promise<void> {
  let encodeError: Error | null = null
  const encoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (e) => {
      encodeError = e instanceof Error ? e : new Error(String(e))
    }
  })
  encoder.configure({
    codec: 'mp4a.40.2',
    sampleRate: buffer.sampleRate,
    numberOfChannels: buffer.numberOfChannels,
    bitrate: 128_000
  })

  // Feed in ~100ms planar chunks.
  const chunkFrames = Math.round(buffer.sampleRate / 10)
  const channels = buffer.numberOfChannels
  const channelData = Array.from({ length: channels }, (_, ch) => buffer.getChannelData(ch))
  for (let start = 0; start < buffer.length; start += chunkFrames) {
    if (encodeError) throw encodeError
    const frames = Math.min(chunkFrames, buffer.length - start)
    const data = new Float32Array(frames * channels)
    for (let ch = 0; ch < channels; ch++) {
      data.set(channelData[ch].subarray(start, start + frames), ch * frames)
    }
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate: buffer.sampleRate,
      numberOfFrames: frames,
      numberOfChannels: channels,
      timestamp: Math.round((start / buffer.sampleRate) * 1_000_000),
      data
    })
    encoder.encode(audioData)
    audioData.close()
  }
  await encoder.flush()
  encoder.close()
  if (encodeError) throw encodeError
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
