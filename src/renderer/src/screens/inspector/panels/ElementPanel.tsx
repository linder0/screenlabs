import type { ClipDoc, OverlayTransform, TextContent } from '@shared/types'
import { Button, Slider } from '@/ui'
import { ChoiceGroup, Divider, FieldLabel, Note, SectionHeading, ToggleRow, pct } from '../primitives'

/**
 * Properties for the selected overlay element: text typography for text
 * elements, or position/size for media (image/video) overlays. All edits flow
 * through `onPatchClip`, which the shell wires to its history-aware clip patch.
 */
export function ElementPanel({
  clip,
  onPatchClip
}: {
  clip: ClipDoc | null
  onPatchClip: (clipId: string, fn: (c: ClipDoc) => ClipDoc) => void
}): React.JSX.Element {
  if (!clip || (clip.text == null && clip.transform == null)) {
    return (
      <section>
        <SectionHeading>Element</SectionHeading>
        <Note className="mt-0">
          Select a text or overlay element on the preview (or timeline) to edit it. Add one with the Text or
          Image buttons above the preview.
        </Note>
      </section>
    )
  }

  if (clip.text != null) {
    const text = clip.text
    const patchText = (patch: Partial<TextContent>): void =>
      onPatchClip(clip.id, (c) => (c.text ? { ...c, text: { ...c.text, ...patch } } : c))
    return (
      <section>
        <SectionHeading>Text</SectionHeading>
        <FieldLabel>Content</FieldLabel>
        <textarea
          value={text.text}
          onChange={(e) => patchText({ text: e.target.value })}
          rows={3}
          className="w-full resize-none rounded-md border border-border bg-panel-2 px-2 py-1.5 text-[12px] text-fg outline-none focus:border-accent"
        />

        <Divider>
          <FieldLabel>Color</FieldLabel>
          <div className="flex items-center gap-2">
            <label
              className="relative block h-7 w-7 rounded-md border border-border"
              style={{ background: text.color }}
              title="Text color"
            >
              <input
                type="color"
                aria-label="Text color"
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                value={text.color}
                onChange={(e) => patchText({ color: e.target.value })}
              />
            </label>
            <span className="text-[12px] text-fg-dim">{text.color}</span>
          </div>
        </Divider>

        <Divider>
          <Slider
            label="Font size"
            value={text.fontSizeRel}
            min={0.02}
            max={0.3}
            step={0.005}
            onChange={(v) => patchText({ fontSizeRel: v })}
            format={pct}
          />
        </Divider>

        <Divider>
          <FieldLabel>Alignment</FieldLabel>
          <ChoiceGroup<NonNullable<TextContent['align']>>
            value={text.align ?? 'center'}
            onChange={(v) => patchText({ align: v })}
            options={[
              { id: 'left', label: 'Left' },
              { id: 'center', label: 'Center' },
              { id: 'right', label: 'Right' }
            ]}
          />
        </Divider>

        <Divider>
          <ToggleRow label="Bold" on={text.bold ?? false} onChange={(on) => patchText({ bold: on })} />
          <ToggleRow
            className="mt-3"
            label="Italic"
            on={text.italic ?? false}
            onChange={(on) => patchText({ italic: on })}
          />
        </Divider>

        <Divider>
          <ToggleRow
            label="Background"
            desc="Draw a filled box behind the text."
            on={text.background != null}
            onChange={(on) => patchText({ background: on ? (text.background ?? '#000000') : undefined })}
          />
          {text.background != null && (
            <div className="mt-2 flex items-center gap-2">
              <label
                className="relative block h-7 w-7 rounded-md border border-border"
                style={{ background: text.background }}
                title="Background color"
              >
                <input
                  type="color"
                  aria-label="Background color"
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                  value={text.background}
                  onChange={(e) => patchText({ background: e.target.value })}
                />
              </label>
              <span className="text-[12px] text-fg-dim">{text.background}</span>
            </div>
          )}
        </Divider>

        <Note>Double-click the text on the preview to edit it inline. Drag a corner to resize.</Note>
      </section>
    )
  }

  // Media overlay (image/video) transform.
  const transform = clip.transform as OverlayTransform
  const patchTransform = (patch: Partial<OverlayTransform>): void =>
    onPatchClip(clip.id, (c) => (c.transform ? { ...c, transform: { ...c.transform, ...patch } } : c))

  return (
    <section>
      <SectionHeading>Overlay</SectionHeading>
      <Slider
        label="Horizontal position"
        value={transform.cx}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => patchTransform({ cx: v })}
        format={pct}
      />
      <div className="mt-3">
        <Slider
          label="Vertical position"
          value={transform.cy}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => patchTransform({ cy: v })}
          format={pct}
        />
      </div>
      <Divider>
        <Slider
          label="Size"
          value={transform.scale}
          min={0.05}
          max={1}
          step={0.01}
          onChange={(v) => patchTransform({ scale: v })}
          format={pct}
        />
      </Divider>
      {(transform.widthScale != null && Math.abs(transform.widthScale - 1) > 0.001) || transform.crop ? (
        <Divider>
          <Button
            variant="ghost"
            fullWidth
            size="sm"
            onClick={() => patchTransform({ widthScale: 1, crop: undefined })}
          >
            Reset crop &amp; stretch
          </Button>
        </Divider>
      ) : null}
      <Note>Drag on the preview to move, drag a corner to resize, or double-click an image to crop.</Note>
    </section>
  )
}
