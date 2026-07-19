import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'

/**
 * The live "program output" sink. Owns an offscreen canvas at output
 * resolution that the playback engine composites CLEAN frames into (no
 * selection chrome, grid, or guides — see usePlaybackEngine), and exposes it as
 * a realtime MediaStream via captureStream(). The stream is the seam every
 * live sink consumes: today the in-app program monitor, later WebRTC /
 * virtual-camera / NDI outputs. Video-only for now; live audio mixdown is a
 * follow-up.
 */

const LIVE_FPS = 60

export interface LiveOutput {
  /** Whether the program output is running. */
  active: boolean
  /** Realtime stream of the clean program frames (null while inactive). */
  stream: MediaStream | null
  start: () => void
  stop: () => void
  toggle: () => void
  /** Program canvas the playback engine composites into (null while inactive). */
  programCanvasRef: MutableRefObject<HTMLCanvasElement | null>
  /** Live flag readable from the rAF loop without re-rendering. */
  liveActiveRef: MutableRefObject<boolean>
}

export function useLiveOutput(outputWidth: number, outputHeight: number): LiveOutput {
  const [active, setActive] = useState(false)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const programCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const liveActiveRef = useRef(false)

  const stop = useCallback((): void => {
    liveActiveRef.current = false
    setActive(false)
    setStream((current) => {
      current?.getTracks().forEach((track) => track.stop())
      return null
    })
    programCanvasRef.current = null
  }, [])

  const start = useCallback((): void => {
    if (liveActiveRef.current) return
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(2, outputWidth)
    canvas.height = Math.max(2, outputHeight)
    programCanvasRef.current = canvas
    liveActiveRef.current = true
    setActive(true)
    setStream(canvas.captureStream(LIVE_FPS))
  }, [outputWidth, outputHeight])

  const toggle = useCallback((): void => {
    if (liveActiveRef.current) stop()
    else start()
  }, [start, stop])

  // Track output-resolution changes while live (aspect switch, crop): resizing
  // the backing store keeps the existing captureStream track alive.
  useEffect(() => {
    const canvas = programCanvasRef.current
    if (!canvas || !liveActiveRef.current) return
    if (canvas.width !== outputWidth || canvas.height !== outputHeight) {
      canvas.width = Math.max(2, outputWidth)
      canvas.height = Math.max(2, outputHeight)
    }
  }, [outputWidth, outputHeight])

  // Never leak a running capture past unmount.
  useEffect(() => () => stop(), [stop])

  return { active, stream, start, stop, toggle, programCanvasRef, liveActiveRef }
}
