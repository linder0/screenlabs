import { useState } from 'react'
import { ChevronDownIcon } from '@/components/icons'
import { Button, cn } from '@/ui'
import { ChoiceGroup, FieldLabel, NOTE, SectionHeading } from '../primitives'

type Model = 'base' | 'small' | 'medium'

const MODELS: { id: Model; label: string }[] = [
  { id: 'base', label: 'Base' },
  { id: 'small', label: 'Small' },
  { id: 'medium', label: 'Medium' }
]

/** Placeholder UI for AI transcript generation (not yet wired to a backend). */
export function TranscriptPanel(): React.JSX.Element {
  const [model, setModel] = useState<Model>('small')
  const [prompt, setPrompt] = useState('')

  return (
    <section>
      <SectionHeading>Generate transcript</SectionHeading>

      <FieldLabel>Language</FieldLabel>
      <button
        type="button"
        className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-border bg-panel-2 px-3 py-2 text-[13px] text-fg hover:bg-panel-hover"
      >
        Auto
        <ChevronDownIcon />
      </button>

      <FieldLabel className="mt-6">AI model to use</FieldLabel>
      <p className={cn('mb-3', NOTE)}>
        A better model produces more accurate results but takes more time and a larger download on first use.
      </p>
      <ChoiceGroup value={model} onChange={setModel} options={MODELS} />

      <FieldLabel className="mt-6">Prompt</FieldLabel>
      <p className={cn('mb-2', NOTE)}>
        A prompt helps generate an accurate transcript — useful for custom names, like your product name.
      </p>
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="e.g. I'm talking about Screen Studio, custom Captions prompt and AI transcript generation"
        className="min-h-[72px] w-full resize-none rounded-lg border border-border bg-panel-2 px-3 py-2 text-[13px] text-fg placeholder:text-fg-dim"
      />

      <Button variant="primary" fullWidth className="mt-4" disabled>
        Generate transcript
      </Button>
    </section>
  )
}
