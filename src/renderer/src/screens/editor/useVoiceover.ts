import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * In-editor microphone recording for voiceovers. Captures the default mic via
 * MediaRecorder (webm/opus) without touching the screen-capture sidecar, so the
 * user can narrate over an already-recorded project. The captured blob and the
 * playhead time at record start are handed back to the caller, which persists it
 * into the project and drops it on an audio track.
 */

export interface VoiceoverCapture {
  buffer: ArrayBuffer
  /** Global timeline seconds where the playhead sat when recording began. */
  startAtSec: number
  /** Wall-clock length of the take, a fallback when metadata probing fails. */
  durationSec: number
}

export interface Voiceover {
  recording: boolean
  /** Seconds elapsed in the current take. */
  elapsed: number
  error: string | null
  /** Begin recording; `startAtSec` anchors the clip on the timeline. */
  start: (startAtSec: number) => Promise<void>
  /** Stop and hand the finished take to `onCapture`. */
  stop: () => Promise<void>
  /** Abort without producing a clip. */
  cancel: () => void
}

function micConstraints(): MediaStreamConstraints {
  // Mirror the recorder widget's mic preferences so voiceovers sound the same.
  const noise = localStorage.getItem('widget.micNoise') !== '0'
  const noAgc = localStorage.getItem('widget.micNoAgc') === '1'
  return {
    audio: {
      noiseSuppression: noise,
      echoCancellation: noise,
      autoGainControl: !noAgc
    }
  }
}

export function useVoiceover(onCapture: (capture: VoiceoverCapture) => void): Voiceover {
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const startAtRef = useRef(0)
  const startedWallRef = useRef(0)
  const cancelledRef = useRef(false)
  const onCaptureRef = useRef(onCapture)
  onCaptureRef.current = onCapture

  const cleanup = useCallback((): void => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    recorderRef.current = null
    chunksRef.current = []
    setRecording(false)
    setElapsed(0)
  }, [])

  useEffect(() => {
    if (!recording) return
    const timer = setInterval(() => setElapsed((Date.now() - startedWallRef.current) / 1000), 200)
    return () => clearInterval(timer)
  }, [recording])

  const start = useCallback(async (startAtSec: number): Promise<void> => {
    if (recorderRef.current) return
    setError(null)
    cancelledRef.current = false
    try {
      const stream = await navigator.mediaDevices.getUserMedia(micConstraints())
      const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm' })
      chunksRef.current = []
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data)
      }
      recorder.onstop = () => {
        const chunks = chunksRef.current
        const cancelled = cancelledRef.current
        const durationSec = (Date.now() - startedWallRef.current) / 1000
        const startAt = startAtRef.current
        cleanup()
        if (cancelled || chunks.length === 0) return
        void new Blob(chunks, { type: 'audio/webm' })
          .arrayBuffer()
          .then((buffer) => onCaptureRef.current({ buffer, startAtSec: startAt, durationSec }))
      }
      streamRef.current = stream
      recorderRef.current = recorder
      startAtRef.current = Math.max(0, startAtSec)
      startedWallRef.current = Date.now()
      recorder.start(1000)
      setElapsed(0)
      setRecording(true)
    } catch (err) {
      cleanup()
      setError(err instanceof Error ? err.message : 'Could not access the microphone.')
    }
  }, [cleanup])

  const stop = useCallback(async (): Promise<void> => {
    const recorder = recorderRef.current
    if (!recorder) return
    if (recorder.state !== 'inactive') recorder.stop()
  }, [])

  const cancel = useCallback((): void => {
    cancelledRef.current = true
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    else cleanup()
  }, [cleanup])

  // Stop the stream if the editor unmounts mid-take.
  useEffect(() => () => {
    cancelledRef.current = true
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') recorder.stop()
    streamRef.current?.getTracks().forEach((t) => t.stop())
  }, [])

  return { recording, elapsed, error, start, stop, cancel }
}
