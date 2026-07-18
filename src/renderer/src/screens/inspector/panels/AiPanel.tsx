import { useRef, useState } from 'react'
import type { AiController } from '@/util/useAi'
import { Button, Spinner, cn } from '@/ui'
import { Divider, FieldLabel, Note, SectionHeading } from '../primitives'

/** Inline OpenAI key setup, shared by the AI and Transcript panels. */
export function ApiKeySetup({ ai }: { ai: AiController }): React.JSX.Element {
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  return (
    <div>
      <FieldLabel>OpenAI API key</FieldLabel>
      <Note className="mt-0 mb-2">
        AI features (transcription, auto-edit, the editing agent) call the OpenAI API. Your key is stored
        locally and never leaves this machine except to reach OpenAI.
      </Note>
      <div className="flex items-center gap-2">
        <input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="sk-…"
          className="min-w-0 flex-1 rounded-lg border border-border bg-panel-2 px-3 py-2 text-[13px] text-fg placeholder:text-fg-dim"
        />
        <Button
          variant="primary"
          disabled={!key.trim() || saving}
          onClick={() => {
            setSaving(true)
            void ai.saveKey(key).finally(() => setSaving(false))
          }}
        >
          Save
        </Button>
      </div>
    </div>
  )
}

/** The AI tab: auto-editing tools plus a chat agent that edits the project. */
export function AiPanel({ ai }: { ai: AiController }): React.JSX.Element {
  const [draft, setDraft] = useState('')
  const listRef = useRef<HTMLDivElement>(null)

  const send = (): void => {
    const text = draft.trim()
    if (!text || ai.chatBusy) return
    setDraft('')
    void ai.sendChat(text).then(() => {
      listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
    })
  }

  return (
    <section className="flex h-full min-h-0 flex-col">
      {ai.keyReady === false && (
        <>
          <SectionHeading>AI</SectionHeading>
          <ApiKeySetup ai={ai} />
          <Divider>
            <SectionHeading>Auto edit</SectionHeading>
          </Divider>
        </>
      )}
      {ai.keyReady !== false && <SectionHeading>Auto edit</SectionHeading>}

      <Button variant="ghost" fullWidth onClick={() => void ai.removeSilences()} disabled={ai.silenceBusy}>
        {ai.silenceBusy ? (
          <>
            <Spinner /> Analyzing audio…
          </>
        ) : (
          'Remove silences'
        )}
      </Button>
      {ai.silenceResult ? (
        <Note>{ai.silenceResult}</Note>
      ) : (
        <Note>Finds silent stretches in the timeline audio and cuts them out. Runs locally; undoable.</Note>
      )}

      <Divider>
        <SectionHeading>Editing agent</SectionHeading>
      </Divider>

      <div ref={listRef} className="min-h-[120px] flex-1 overflow-y-auto">
        {ai.chatMessages.length === 0 && (
          <Note className="mt-0">
            Ask for edits in plain language — “zoom in on the top right from 5s to 9s”, “cut the first 3
            seconds”, “switch to a dark background and add padding”.
          </Note>
        )}
        <div className="flex flex-col gap-2">
          {ai.chatMessages.map((m, i) => (
            <div
              key={i}
              className={cn(
                'max-w-[92%] rounded-lg px-3 py-2 text-[12px] leading-[1.55] whitespace-pre-wrap',
                m.role === 'user' ? 'self-end bg-accent/25 text-fg' : 'self-start bg-panel-2 text-fg'
              )}
            >
              {m.content}
            </div>
          ))}
          {ai.chatBusy && (
            <div className="flex items-center gap-2 self-start rounded-lg bg-panel-2 px-3 py-2 text-[12px] text-fg-dim">
              <Spinner /> Editing…
            </div>
          )}
          {ai.chatError && <div className="text-[12px] text-danger-soft">{ai.chatError}</div>}
        </div>
      </div>

      <div className="mt-3 flex items-end gap-2">
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
          placeholder={ai.keyReady === false ? 'Add an API key above to chat' : 'Describe an edit…'}
          disabled={ai.keyReady !== true}
          rows={2}
          className="min-h-[40px] min-w-0 flex-1 resize-none rounded-lg border border-border bg-panel-2 px-3 py-2 text-[13px] text-fg placeholder:text-fg-dim"
        />
        <Button variant="primary" onClick={send} disabled={!draft.trim() || ai.chatBusy || ai.keyReady !== true}>
          Send
        </Button>
      </div>
    </section>
  )
}
