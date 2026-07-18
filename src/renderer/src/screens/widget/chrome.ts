/**
 * Shared chrome for the floating widget windows: fills the transparent OS
 * window and centers content. Only the visible glass island is draggable; the
 * large transparent canvas must stay click-through.
 */
export const WIDGET_BASE = 'flex h-screen items-center justify-center select-none'

/** Opaque panel shared by the widget bar, recording control, and countdown. */
export const WIDGET_GLASS =
  'drag border border-white/[0.09] bg-glass shadow-glass [&_button]:no-drag'
