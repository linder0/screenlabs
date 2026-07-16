import { useEffect, useState } from 'react'

/** Resolution of the precomputed waveform; rendered stretched at any zoom. */
const BUCKETS = 1000

/**
 * Decodes the recording's audio track and returns normalized peak amplitudes
 * (0..1) per bucket for waveform rendering. Empty until decoded, and empty when
 * the recording has no audio.
 */
export function useWaveform(videoUrl: string, hasAudio: boolean): number[] {
  const [peaks, setPeaks] = useState<number[]>([])

  useEffect(() => {
    setPeaks([])
    if (!hasAudio || !videoUrl) return
    let cancelled = false

    const run = async (): Promise<void> => {
      const res = await fetch(videoUrl)
      const bytes = await res.arrayBuffer()
      const Ctx: typeof AudioContext =
        window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      const ctx = new Ctx()
      let audio: AudioBuffer
      try {
        audio = await ctx.decodeAudioData(bytes)
      } finally {
        void ctx.close()
      }

      const channel = audio.getChannelData(0)
      const block = Math.max(1, Math.floor(channel.length / BUCKETS))
      const out = new Array<number>(BUCKETS)
      let max = 0
      for (let i = 0; i < BUCKETS; i++) {
        let peak = 0
        const start = i * block
        const end = Math.min(start + block, channel.length)
        for (let j = start; j < end; j++) {
          const v = Math.abs(channel[j])
          if (v > peak) peak = v
        }
        out[i] = peak
        if (peak > max) max = peak
      }
      const normalized = max > 0 ? out.map((v) => v / max) : out
      if (!cancelled) setPeaks(normalized)
    }

    run().catch(() => {
      /* no audio / decode failure: leave empty */
    })
    return () => {
      cancelled = true
    }
  }, [videoUrl, hasAudio])

  return peaks
}
