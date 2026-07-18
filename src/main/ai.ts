import { app } from 'electron'
import { readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import type { ChatMessage, Transcript } from '@shared/types'

/**
 * Thin OpenAI client for the AI layer: Whisper transcription and JSON chat
 * completions. The key comes from OPENAI_API_KEY or a settings.json the user
 * can populate from the editor UI.
 */

interface Settings {
  openaiApiKey?: string
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

async function readSettings(): Promise<Settings> {
  try {
    return JSON.parse(await readFile(settingsPath(), 'utf8')) as Settings
  } catch {
    return {}
  }
}

export async function setApiKey(key: string): Promise<void> {
  const settings = await readSettings()
  settings.openaiApiKey = key.trim()
  await writeFile(settingsPath(), JSON.stringify(settings, null, 2))
}

export async function getApiKey(): Promise<string | null> {
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY
  const settings = await readSettings()
  return settings.openaiApiKey || null
}

export async function hasApiKey(): Promise<boolean> {
  return (await getApiKey()) !== null
}

async function requireKey(): Promise<string> {
  const key = await getApiKey()
  if (!key) throw new Error('No OpenAI API key configured. Add one in the AI panel.')
  return key
}

interface WhisperSegment {
  start: number
  end: number
  text: string
}

interface WhisperResponse {
  language?: string
  segments?: WhisperSegment[]
  text?: string
}

export async function transcribe(wav: ArrayBuffer): Promise<Transcript> {
  const key = await requireKey()
  const form = new FormData()
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'audio.wav')
  form.append('model', 'whisper-1')
  form.append('response_format', 'verbose_json')

  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Transcription failed (${res.status}): ${body.slice(0, 300)}`)
  }
  const data = (await res.json()) as WhisperResponse
  const segments = (data.segments ?? []).map((s, i) => ({
    id: `seg-${i}`,
    start: s.start,
    end: s.end,
    text: s.text.trim()
  }))
  // Whisper occasionally returns no segments for very short audio; fall back
  // to one segment covering the whole text.
  if (segments.length === 0 && data.text) {
    segments.push({ id: 'seg-0', start: 0, end: 0, text: data.text.trim() })
  }
  return { language: data.language, createdAt: Date.now(), segments }
}

export async function chat(payload: { system: string; messages: ChatMessage[] }): Promise<string> {
  const key = await requireKey()
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: payload.system }, ...payload.messages]
    })
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Chat failed (${res.status}): ${body.slice(0, 300)}`)
  }
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] }
  const content = data.choices?.[0]?.message?.content
  if (!content) throw new Error('Chat returned no content')
  return content
}
