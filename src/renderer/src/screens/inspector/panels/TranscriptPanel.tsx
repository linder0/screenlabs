import { formatTime } from '@/util/format'
import type { AiController } from '@/util/useAi'
import { ScissorsIcon } from '@/components/icons'
import { Button, Spinner, cn } from '@/ui'
import { Note, SectionHeading } from '../primitives'
import { ApiKeySetup } from './AiPanel'

/** Whisper transcript synced to the timeline: click to seek, cut to edit. */
export function TranscriptPanel({
  ai,
  currentTime,
  onSeek
}: {
  ai: AiController
  currentTime: number
  onSeek: (t: number) => void
}): React.JSX.Element {
  if (ai.keyReady === false) {
    return (
      <section>
        <SectionHeading>Transcript</SectionHeading>
        <ApiKeySetup ai={ai} />
      </section>
    )
  }

  return (
    <section>
      <SectionHeading>Transcript</SectionHeading>
      <Button variant="primary" fullWidth onClick={() => void ai.generateTranscript()} disabled={ai.transcribing || ai.keyReady !== true}>
        {ai.transcribing ? (
          <>
            <Spinner /> Transcribing…
          </>
        ) : ai.transcript ? (
          'Re-generate transcript'
        ) : (
          'Generate transcript'
        )}
      </Button>
      {ai.transcriptError && <Note className="text-danger-soft">{ai.transcriptError}</Note>}
      {!ai.transcript && !ai.transcriptError && (
        <Note>
          Transcribes the timeline audio with Whisper. Click a line to seek; cut a line to delete that part of
          the video — editing by text.
        </Note>
      )}

      {ai.transcript && (
        <div className="mt-4 flex flex-col gap-1">
          {ai.transcript.segments.length === 0 && <Note>No speech detected.</Note>}
          {ai.transcript.segments.map((seg) => {
            const active = currentTime >= seg.start && currentTime <= seg.end
            return (
              <div
                key={seg.id}
                className={cn(
                  'group flex cursor-pointer items-start gap-2 rounded-lg border border-transparent bg-panel-2 px-2.5 py-2 text-left text-[12px] leading-[1.5] text-fg hover:border-border',
                  active && 'border-accent bg-accent/[0.14]'
                )}
                onClick={() => onSeek(seg.start)}
              >
                <span className="mt-px flex-shrink-0 text-[10px] text-fg-dim tabular-nums">
                  {formatTime(seg.start)}
                </span>
                <span className="min-w-0 flex-1">{seg.text}</span>
                <button
                  type="button"
                  className="flex h-5 w-5 flex-shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-dim opacity-0 transition-opacity group-hover:opacity-100 hover:bg-danger hover:text-white"
                  title="Cut this part from the video"
                  aria-label="Cut this part from the video"
                  onClick={(e) => {
                    e.stopPropagation()
                    ai.cutSegment(seg.id)
                  }}
                >
                  <ScissorsIcon size={12} />
                </button>
              </div>
            )
          })}
          <Note>Times reflect the timeline when transcribed — re-generate after heavy edits.</Note>
        </div>
      )}
    </section>
  )
}
