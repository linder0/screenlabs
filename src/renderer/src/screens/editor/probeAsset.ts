import type { LoadedAsset } from '@shared/types'

/** Fill in dimensions/duration/audio for a freshly imported asset. */
export async function probeAsset(asset: LoadedAsset): Promise<LoadedAsset> {
  if (asset.kind === 'image') {
    if (asset.width > 0) return asset
    const img = new Image()
    img.src = asset.url
    await img.decode()
    return { ...asset, width: img.naturalWidth, height: img.naturalHeight }
  }
  if (asset.width > 0 && asset.durationSec > 0) return asset
  const video = document.createElement('video')
  video.src = asset.url
  video.preload = 'metadata'
  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve()
    video.onerror = () => reject(new Error(`Could not read ${asset.name}`))
  })
  const width = video.videoWidth
  const height = video.videoHeight
  const durationSec = Number.isFinite(video.duration) ? video.duration : 0
  video.removeAttribute('src')
  video.load()
  // Audio detection: try decoding the container's audio track.
  let hasAudio = false
  try {
    const bytes = await (await fetch(asset.url)).arrayBuffer()
    const ctx = new AudioContext()
    try {
      await ctx.decodeAudioData(bytes)
      hasAudio = true
    } finally {
      void ctx.close()
    }
  } catch {
    hasAudio = false
  }
  return { ...asset, width, height, durationSec, hasAudio }
}
