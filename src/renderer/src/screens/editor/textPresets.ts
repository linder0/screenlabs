import type { OverlayTransform, TextContent } from '@shared/types'
import { DEFAULT_TEXT_FONT } from '@/engine/compositor'

/**
 * Reusable text styles for the media panel's Text group (Canva-style inserts).
 * Each preset is a complete TextContent plus an optional placement override —
 * inserting one goes through the same addTextOverlay path as the toolbar
 * button, so presets stay plain data.
 */

export interface TextPreset {
  id: string
  name: string
  text: TextContent
  /** Placement override; omitted fields keep the default centered transform. */
  transform?: Partial<OverlayTransform>
}

export const TEXT_PRESETS: TextPreset[] = [
  {
    id: 'title',
    name: 'Title',
    text: {
      text: 'Title',
      fontFamily: DEFAULT_TEXT_FONT,
      fontSizeRel: 0.12,
      color: '#ffffff',
      bold: true,
      align: 'center'
    },
    transform: { cy: 0.4 }
  },
  {
    id: 'subtitle',
    name: 'Subtitle',
    text: {
      text: 'Subtitle',
      fontFamily: DEFAULT_TEXT_FONT,
      fontSizeRel: 0.055,
      color: 'rgba(255,255,255,0.85)',
      align: 'center'
    },
    transform: { cy: 0.55 }
  },
  {
    id: 'lower-third',
    name: 'Lower third',
    text: {
      text: 'Lower third',
      fontFamily: DEFAULT_TEXT_FONT,
      fontSizeRel: 0.05,
      color: '#ffffff',
      bold: true,
      align: 'left',
      background: 'rgba(10,10,12,0.78)'
    },
    transform: { cx: 0.22, cy: 0.82 }
  },
  {
    id: 'caption',
    name: 'Caption',
    text: {
      text: 'Caption',
      fontFamily: DEFAULT_TEXT_FONT,
      fontSizeRel: 0.04,
      color: '#ffffff',
      align: 'center',
      background: 'rgba(0,0,0,0.65)'
    },
    transform: { cy: 0.9 }
  }
]
