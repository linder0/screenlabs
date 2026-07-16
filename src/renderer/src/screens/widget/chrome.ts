/**
 * Shared chrome for the floating widget windows: fills the transparent OS
 * window, centers content, and makes the whole surface draggable while keeping
 * interactive children clickable.
 */
export const WIDGET_BASE =
  'flex h-screen items-center justify-center drag select-none [&_button]:no-drag'

/** Frosted-glass panel look shared by the widget bar, source list, and countdown. */
export const WIDGET_GLASS = 'border border-white/[0.08] bg-glass shadow-glass backdrop-blur-[24px]'
