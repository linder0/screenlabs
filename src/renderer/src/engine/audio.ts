import type { Sequence } from './sequence'
import type { StyleSettings } from './types'

/**
 * Timeline audio assembly: decode each clip's audio sources (system audio from
 * the screen recording, plus the mic companion track) and render them onto one
 * buffer via OfflineAudioContext. Used by both the exporter (48k stereo) and
 * transcription (16k mono WAV).
 */

const decodeCache = new Map<string, Promise<AudioBuffer | null>>()

async function decodeUrl(url: string): Promise<AudioBuffer | null> {
  let promise = decodeCache.get(url)
  if (!promise) {
    promise = (async () => {
      try {
        const res = await fetch(url)
        const bytes = await res.arrayBuffer()
        const ctx = new AudioContext()
        try {
          return await ctx.decodeAudioData(bytes)
        } finally {
          void ctx.close()
        }
      } catch {
        return null
      }
    })()
    decodeCache.set(url, promise)
  }
  return promise
}

export interface RenderAudioOptions {
  sampleRate?: number
  numberOfChannels?: number
}

/** Render the whole timeline's audio mix; null when there is nothing audible. */
export async function renderTimelineAudio(
  sequence: Sequence,
  style: Pick<StyleSettings, 'muteMic' | 'muteSystem'>,
  { sampleRate = 48000, numberOfChannels = 2 }: RenderAudioOptions = {}
): Promise<AudioBuffer | null> {
  if (sequence.durationSec <= 0) return null

  interface Placement {
    buffer: AudioBuffer
    when: number
    offset: number
    duration: number
    gain: number
  }
  const placements: Placement[] = []

  if (!sequence.mainMuted) {
    for (const clip of sequence.clips) {
      const volume = clip.doc.volume ?? 1
      if (volume <= 0.001) continue
      const sources: string[] = []
      if (clip.asset.hasAudio && !style.muteSystem) sources.push(clip.asset.url)
      if (clip.asset.micUrl && !style.muteMic) sources.push(clip.asset.micUrl)
      for (const url of sources) {
        const buffer = await decodeUrl(url)
        if (!buffer) continue
        const offset = Math.min(clip.doc.inSec, Math.max(0, buffer.duration - 0.01))
        const duration = Math.min(clip.durationSec, Math.max(0, buffer.duration - offset))
        if (duration <= 0.01) continue
        placements.push({ buffer, when: clip.offsetSec, offset, duration, gain: volume })
      }
    }
  }
  for (const overlay of sequence.overlays) {
    const volume = overlay.doc.volume ?? 1
    if (!overlay.asset || overlay.track.muted || !overlay.asset.hasAudio || volume <= 0.001) continue
    const buffer = await decodeUrl(overlay.asset.url)
    if (!buffer) continue
    const offset = Math.min(overlay.doc.inSec, Math.max(0, buffer.duration - 0.01))
    const duration = Math.min(overlay.durationSec, Math.max(0, buffer.duration - offset))
    if (duration <= 0.01) continue
    placements.push({ buffer, when: overlay.offsetSec, offset, duration, gain: volume })
  }
  if (placements.length === 0) return null

  const frames = Math.ceil(sequence.durationSec * sampleRate)
  const offline = new OfflineAudioContext(numberOfChannels, Math.max(1, frames), sampleRate)
  for (const p of placements) {
    const source = offline.createBufferSource()
    source.buffer = p.buffer
    const gain = offline.createGain()
    gain.gain.value = p.gain
    source.connect(gain)
    gain.connect(offline.destination)
    source.start(p.when, p.offset, p.duration)
  }
  return offline.startRendering()
}

/** Encode an AudioBuffer as 16-bit PCM WAV. */
export function audioBufferToWav(buffer: AudioBuffer): ArrayBuffer {
  const channels = buffer.numberOfChannels
  const sampleRate = buffer.sampleRate
  const frames = buffer.length
  const bytesPerSample = 2
  const dataSize = frames * channels * bytesPerSample
  const out = new ArrayBuffer(44 + dataSize)
  const view = new DataView(out)

  const writeString = (offset: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i))
  }
  writeString(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeString(8, 'WAVE')
  writeString(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * bytesPerSample, true)
  view.setUint16(32, channels * bytesPerSample, true)
  view.setUint16(34, 16, true)
  writeString(36, 'data')
  view.setUint32(40, dataSize, true)

  let offset = 44
  const channelData = Array.from({ length: channels }, (_, ch) => buffer.getChannelData(ch))
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const v = Math.max(-1, Math.min(1, channelData[ch][i]))
      view.setInt16(offset, v < 0 ? v * 0x8000 : v * 0x7fff, true)
      offset += bytesPerSample
    }
  }
  return out
}

/** Silent spans (global seconds) detected from the timeline's audio mix. */
export interface SilentSpan {
  start: number
  end: number
}

/** Find silences in the timeline mix: RMS below threshold for >= minLenSec. */
export async function detectSilences(
  sequence: Sequence,
  style: Pick<StyleSettings, 'muteMic' | 'muteSystem'>,
  { threshold = 0.015, minLenSec = 1.2, padSec = 0.2 } = {}
): Promise<SilentSpan[]> {
  const mix = await renderTimelineAudio(sequence, style, { sampleRate: 16000, numberOfChannels: 1 })
  if (!mix) return []
  const data = mix.getChannelData(0)
  const windowSize = Math.round(mix.sampleRate * 0.05)
  const spans: SilentSpan[] = []
  let silentStart: number | null = null
  for (let i = 0; i < data.length; i += windowSize) {
    let sum = 0
    const end = Math.min(i + windowSize, data.length)
    for (let j = i; j < end; j++) sum += data[j] * data[j]
    const rms = Math.sqrt(sum / Math.max(1, end - i))
    const t = i / mix.sampleRate
    if (rms < threshold) {
      if (silentStart === null) silentStart = t
    } else if (silentStart !== null) {
      if (t - silentStart >= minLenSec) spans.push({ start: silentStart + padSec, end: t - padSec })
      silentStart = null
    }
  }
  if (silentStart !== null && mix.duration - silentStart >= minLenSec) {
    spans.push({ start: silentStart + padSec, end: mix.duration })
  }
  return spans.filter((s) => s.end - s.start > 0.2)
}
