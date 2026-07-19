// Pure decision logic for "what should re-activating the app do?" — kept free of
// any electron imports so it can be unit-tested (see scripts/engine-test.ts).
//
// The subtle, regression-prone rules this encodes:
//  - The notch pill is an always-on-top window, so while it's enabled the app
//    ALWAYS has a window. macOS only fires `activate` (applicationShouldHandle-
//    Reopen) when the app has NO ordinary windows, so with the pill on, Cmd-Tab
//    back never fires `activate`. We therefore also listen to `did-become-active`
//    (every frontmost transition). The pill must never count as the app's page.
//  - `did-become-active` fires on ordinary in-app refocus too, so it must no-op
//    when an editor is already the focused/front window. Crucially this uses
//    FOCUS, not visibility: a fullscreen editor on its own Space reports visible
//    even when the pill (on another Space) is what's actually on screen.
//  - Clicking the pill (to drop its switcher) can itself make the app frontmost,
//    firing `did-become-active`. The notch must NEVER be a reason to surface the
//    editor — clicking the pill opens the dropdown, not the window. So a fresh
//    notch interaction suppresses activation entirely. Deliberately opening a
//    project from the notch (its files-panel name, the app icon) goes through the
//    dedicated IPC that shows the window directly, so suppressing the *implicit*
//    activation here doesn't stop those explicit actions.
//  - Never surface the editor over a running capture or the recorder widget.

/** A rectangle in the notch window's own coordinate space, as the renderer
 * publishes it: `x`/`y` are the top-left, `width`/`height` the size. */
export interface NotchRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Is the screen point `(px, py)` inside any of the notch's interactive UI rects?
 * The rects are window-relative, so they're offset by the window's top-left
 * `(wx, wy)`. This is the single source of truth for two things that MUST agree:
 *  - the click-through cursor poll (which pixels capture the mouse), and
 *  - the race-free "did this (re)activation come from clicking the notch?" check.
 * Keeping it pure lets it be unit-tested so the recurring notch click bugs —
 * clicks falling through the pane, and pill clicks surfacing the editor — can't
 * silently regress. Half-open on the right/bottom edges to match DOM hit-testing.
 */
export function pointerInNotchRects(
  px: number,
  py: number,
  wx: number,
  wy: number,
  rects: readonly NotchRect[]
): boolean {
  return rects.some(
    (r) => px >= wx + r.x && px < wx + r.x + r.width && py >= wy + r.y && py < wy + r.y + r.height
  )
}

/** Inputs deciding whether the ambient notch pill should currently be visible. */
export interface NotchVisibilityState {
  /** Headless test process — never show windows. */
  isE2E: boolean
  /** The pill is enabled (View-menu toggle). */
  notchEnabled: boolean
  /** A capture is running; the pill would bleed into a display recording. */
  isRecording: boolean
  /** One of our own windows is the frontmost app right now. */
  appActive: boolean
}

/**
 * Should the notch pill be on screen? It's an ambient, out-of-app affordance
 * (switch/preview projects, drop files, open home) that only duplicates the
 * editor's own chrome while you're working in it — so it shows ONLY when it's
 * enabled, no capture is running, and the app is NOT frontmost. It surfaces when
 * you switch away and tucks itself away the moment one of our windows is focused.
 * Pure so the single visibility rule can be unit-tested and can't silently drift
 * across the several call sites that reconcile it.
 */
export function shouldShowNotch(state: NotchVisibilityState): boolean {
  if (state.isE2E) return false
  if (!state.notchEnabled) return false
  if (state.isRecording) return false
  return !state.appActive
}

export type ActivationTrigger = 'activate' | 'did-become-active'

export interface ActivationState {
  /** Headless test process — never touch windows. */
  isE2E: boolean
  /** A capture is in progress; editors are intentionally hidden. */
  isRecording: boolean
  /** The recorder setup widget/island is on screen. */
  widgetVisible: boolean
  /** An editor window exists (visible, hidden, or minimized). */
  hasEditorWindow: boolean
  /** An editor window is the focused/front window right now. */
  editorFocused: boolean
  /** The user just interacted with the notch (pill/switcher). When true, this
   * (re)activation was caused by the notch itself, so it must not surface the
   * editor — clicking the pill opens its dropdown, never the window. */
  notchInteracting: boolean
  /** Folder of the project the editor currently has open, if any. */
  currentProjectFolder: string | null
  /** Folder of the most recently opened project this session (sticky). */
  lastProjectFolder: string | null
}

export type ActivationAction =
  | { type: 'none' }
  | { type: 'focus-editor' }
  | { type: 'open-project'; folder: string }
  | { type: 'open-home' }

/**
 * Decide how the app should respond when it is (re)activated. Returns a
 * description of the action; the caller performs the actual window work.
 */
export function decideActivation(state: ActivationState, trigger: ActivationTrigger): ActivationAction {
  if (state.isE2E) return { type: 'none' }
  if (state.isRecording) return { type: 'none' }
  if (state.widgetVisible) return { type: 'none' }
  // Clicking the pill can make the app frontmost (or fire `activate`), but the
  // notch is never a page: interacting with it must NOT surface the editor.
  // Explicit "open in editor" actions from the notch use their own IPC that
  // shows the window directly, so they're unaffected by this guard.
  if (state.notchInteracting) return { type: 'none' }
  // `did-become-active` also fires on normal in-app refocus; skip when an editor
  // is already front. `activate` only fires on Dock click / reopen, where
  // surfacing is always the right call.
  if (trigger === 'did-become-active' && state.editorFocused) return { type: 'none' }

  if (state.hasEditorWindow) return { type: 'focus-editor' }

  const folder = state.currentProjectFolder ?? state.lastProjectFolder
  return folder ? { type: 'open-project', folder } : { type: 'open-home' }
}
