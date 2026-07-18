import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatMessage, Transcript } from '@shared/types'
import { audioBufferToWav, detectSilences, renderTimelineAudio } from '@/engine/audio'
import type { Sequence } from '@/engine/sequence'
import type { StyleSettings } from '@/engine/types'

/** Structured edits the AI agent may apply to the project document. */
export type AiOp =
  | { op: 'setStyle'; patch: Partial<StyleSettings> }
  | { op: 'cutRange'; start: number; end: number }
  | { op: 'addZoom'; start: number; end: number; zoom?: number; cx?: number; cy?: number }
  | { op: 'removeZoom'; id: string }
  | { op: 'setClipVolume'; clipId: string; volume: number }
  | { op: 'moveClip'; clipId: string; toIndex: number }
  | { op: 'removeClip'; clipId: string }
  | { op: 'trimClip'; clipId: string; inSec?: number; outSec?: number }

export interface AiController {
  /** null while checking; then whether an OpenAI key is configured. */
  keyReady: boolean | null
  saveKey(key: string): Promise<void>
  transcript: Transcript | null
  transcribing: boolean
  transcriptError: string | null
  generateTranscript(): Promise<void>
  /** Cut a transcript segment's time range from the timeline. */
  cutSegment(segmentId: string): void
  removeSilences(): Promise<void>
  silenceBusy: boolean
  silenceResult: string | null
  chatMessages: ChatMessage[]
  chatBusy: boolean
  chatError: string | null
  sendChat(text: string): Promise<void>
}

export interface UseAiOptions {
  projectFolder: string
  getSequence(): Sequence
  getStyle(): StyleSettings
  /** Compact JSON description of the project for the agent's system prompt. */
  getSummary(): string
  /** Apply structured ops (one undoable step); returns human-readable notes. */
  applyOps(ops: AiOp[]): string[]
  /** Remove multiple global time ranges (one undoable step). */
  cutRanges(spans: { start: number; end: number }[]): void
}

const SYSTEM_PROMPT = `You are the editing agent inside a screen-recording video editor.
The user's project is a timeline of clips with camera zooms and style settings.
You respond ONLY with a JSON object: {"reply": string, "ops": Op[]}.
"reply" is a short friendly summary of what you did (or an answer, if no edits are needed).
"ops" is a list of edits to apply, possibly empty. Times are seconds on the global timeline.

Op shapes:
{"op":"setStyle","patch":{...}} — patch style settings. Keys: background (string preset id), padding (0..0.25), cornerRadius (0..40), shadow (0..1), zoomIntensity (0..1), cursorSize (0.5..3), showCursor (bool), aspect ("source"|"16:9"|"9:16"|"1:1"|"4:3"), crop (normalized {"x":0..1,"y":0..1,"width":0.01..1,"height":0.01..1}), muteMic (bool), muteSystem (bool), webcamEnabled (bool), webcamPosition ("br"|"bl"|"tr"|"tl"), webcamSize (0.1..0.4).
{"op":"cutRange","start":s,"end":s} — delete a global time range from the timeline.
{"op":"addZoom","start":s,"end":s,"zoom":1..4,"cx":0..1,"cy":0..1} — add a camera zoom over a range.
{"op":"removeZoom","id":"..."} — remove a zoom by its id.
{"op":"setClipVolume","clipId":"...","volume":0..1}
{"op":"moveClip","clipId":"...","toIndex":n}
{"op":"removeClip","clipId":"..."}
{"op":"trimClip","clipId":"...","inSec":s,"outSec":s} — set trim points in the clip's SOURCE time.

Only use ids that appear in the project state. Keep edits minimal and faithful to the request.`

export function useAi({
  projectFolder,
  getSequence,
  getStyle,
  getSummary,
  applyOps,
  cutRanges
}: UseAiOptions): AiController {
  const [keyReady, setKeyReady] = useState<boolean | null>(null)
  const [transcript, setTranscript] = useState<Transcript | null>(null)
  const [transcribing, setTranscribing] = useState(false)
  const [transcriptError, setTranscriptError] = useState<string | null>(null)
  const [silenceBusy, setSilenceBusy] = useState(false)
  const [silenceResult, setSilenceResult] = useState<string | null>(null)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [chatBusy, setChatBusy] = useState(false)
  const [chatError, setChatError] = useState<string | null>(null)

  // Latest callbacks without re-creating handlers.
  const opts = useRef({ getSequence, getStyle, getSummary, applyOps, cutRanges })
  opts.current = { getSequence, getStyle, getSummary, applyOps, cutRanges }

  useEffect(() => {
    void window.ai.hasKey().then(setKeyReady)
    void window.projects.loadTranscript(projectFolder).then(setTranscript)
  }, [projectFolder])

  const saveKey = useCallback(async (key: string): Promise<void> => {
    await window.ai.setKey(key)
    setKeyReady(await window.ai.hasKey())
  }, [])

  const generateTranscript = useCallback(async (): Promise<void> => {
    setTranscribing(true)
    setTranscriptError(null)
    try {
      const mix = await renderTimelineAudio(opts.current.getSequence(), opts.current.getStyle(), {
        sampleRate: 16000,
        numberOfChannels: 1
      })
      if (!mix) throw new Error('The timeline has no audible audio to transcribe.')
      const result = await window.ai.transcribe(audioBufferToWav(mix))
      setTranscript(result)
      await window.projects.saveTranscript(projectFolder, result)
    } catch (err) {
      setTranscriptError(err instanceof Error ? err.message : String(err))
    } finally {
      setTranscribing(false)
    }
  }, [projectFolder])

  const cutSegment = useCallback(
    (segmentId: string): void => {
      setTranscript((prev) => {
        if (!prev) return prev
        const seg = prev.segments.find((s) => s.id === segmentId)
        if (!seg) return prev
        opts.current.cutRanges([{ start: seg.start, end: seg.end }])
        const cutLen = seg.end - seg.start
        // Keep remaining segment times aligned with the shortened timeline.
        const segments = prev.segments
          .filter((s) => s.id !== segmentId)
          .map((s) => (s.start >= seg.end ? { ...s, start: s.start - cutLen, end: s.end - cutLen } : s))
        const next = { ...prev, segments }
        void window.projects.saveTranscript(projectFolder, next)
        return next
      })
    },
    [projectFolder]
  )

  const removeSilences = useCallback(async (): Promise<void> => {
    setSilenceBusy(true)
    setSilenceResult(null)
    try {
      const spans = await detectSilences(opts.current.getSequence(), opts.current.getStyle())
      if (spans.length === 0) {
        setSilenceResult('No silent stretches found.')
        return
      }
      opts.current.cutRanges(spans)
      const total = spans.reduce((sum, s) => sum + (s.end - s.start), 0)
      setSilenceResult(`Removed ${spans.length} silent stretch${spans.length === 1 ? '' : 'es'} (${total.toFixed(1)}s).`)
    } catch (err) {
      setSilenceResult(err instanceof Error ? err.message : String(err))
    } finally {
      setSilenceBusy(false)
    }
  }, [])

  const sendChat = useCallback(async (text: string): Promise<void> => {
    const userMessage: ChatMessage = { role: 'user', content: text }
    setChatMessages((prev) => [...prev, userMessage])
    setChatBusy(true)
    setChatError(null)
    try {
      const system = `${SYSTEM_PROMPT}\n\nCurrent project state:\n${opts.current.getSummary()}`
      const history = [...chatMessagesRef.current, userMessage].slice(-12)
      const raw = await window.ai.chat({ system, messages: history })
      let reply = raw
      let notes: string[] = []
      try {
        const parsed = JSON.parse(raw) as { reply?: string; ops?: AiOp[] }
        reply = parsed.reply ?? raw
        if (Array.isArray(parsed.ops) && parsed.ops.length > 0) {
          notes = opts.current.applyOps(parsed.ops)
        }
      } catch {
        // Model returned non-JSON; surface it verbatim.
      }
      const content = notes.length > 0 ? `${reply}\n\n${notes.map((n) => `• ${n}`).join('\n')}` : reply
      setChatMessages((prev) => [...prev, { role: 'assistant', content }])
    } catch (err) {
      setChatError(err instanceof Error ? err.message : String(err))
    } finally {
      setChatBusy(false)
    }
  }, [])

  // Ref mirror so sendChat sees the latest history without re-creating.
  const chatMessagesRef = useRef(chatMessages)
  chatMessagesRef.current = chatMessages

  return {
    keyReady,
    saveKey,
    transcript,
    transcribing,
    transcriptError,
    generateTranscript,
    cutSegment,
    removeSilences,
    silenceBusy,
    silenceResult,
    chatMessages,
    chatBusy,
    chatError,
    sendChat
  }
}
