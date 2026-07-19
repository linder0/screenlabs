import type { KeyEvent, RawEvent } from '@shared/types'

/**
 * Keystroke overlay reconstruction. Key events carry a macOS virtual key code
 * and a modifier bitmask; we rebuild a Screen Studio-style display string:
 * chords ("⌘⇧K") get their own pill, plain typing accumulates into a run
 * ("HELLO WOR…") that fades shortly after the last press.
 */

const HOLD_SEC = 1.4 // how long a keystroke stays on screen after the press
const CHAIN_GAP_SEC = 1.0 // max gap between plain chars that still extends a typing run
const FADE_OUT_SEC = 0.25
const FADE_IN_SEC = 0.08
const MAX_RUN_CHARS = 16

const MOD_CMD = 1
const MOD_SHIFT = 2
const MOD_OPTION = 4
const MOD_CTRL = 8

/** macOS (ANSI) virtual key code → display label. */
const KEY_LABELS: Record<number, string> = {
  0: 'A', 1: 'S', 2: 'D', 3: 'F', 4: 'H', 5: 'G', 6: 'Z', 7: 'X', 8: 'C', 9: 'V',
  11: 'B', 12: 'Q', 13: 'W', 14: 'E', 15: 'R', 16: 'Y', 17: 'T',
  18: '1', 19: '2', 20: '3', 21: '4', 22: '6', 23: '5', 24: '=', 25: '9', 26: '7',
  27: '-', 28: '8', 29: '0', 30: ']', 31: 'O', 32: 'U', 33: '[', 34: 'I', 35: 'P',
  37: 'L', 38: 'J', 39: "'", 40: 'K', 41: ';', 42: '\\', 43: ',', 44: '/',
  45: 'N', 46: 'M', 47: '.', 50: '`',
  65: '.', 67: '*', 69: '+', 75: '/', 78: '-', 81: '=',
  82: '0', 83: '1', 84: '2', 85: '3', 86: '4', 87: '5', 88: '6', 89: '7', 90: '8', 91: '9'
}

/** Keys that always render as their own pill (never merge into a typing run). */
const SPECIAL_LABELS: Record<number, string> = {
  36: '↩', 48: '⇥', 53: 'esc', 76: '↩',
  105: 'F13', 107: 'F14', 113: 'F15', 114: '?',
  115: '↖', 116: '⇞', 117: '⌦', 119: '↘', 121: '⇟',
  122: 'F1', 120: 'F2', 99: 'F3', 118: 'F4', 96: 'F5', 97: 'F6', 98: 'F7',
  100: 'F8', 101: 'F9', 109: 'F10', 103: 'F11', 111: 'F12',
  123: '←', 124: '→', 125: '↓', 126: '↑'
}

const SPACE_CODE = 49
const BACKSPACE_CODE = 51

function modSymbols(mods: number): string {
  let out = ''
  if (mods & MOD_CTRL) out += '⌃'
  if (mods & MOD_OPTION) out += '⌥'
  if (mods & MOD_SHIFT) out += '⇧'
  if (mods & MOD_CMD) out += '⌘'
  return out
}

export interface KeystrokeDisplay {
  label: string
  /** 0..1 fade envelope so the pill eases in/out instead of popping. */
  alpha: number
}

export interface KeystrokeTrack {
  hasData: boolean
  at(t: number): KeystrokeDisplay | null
}

interface Span {
  start: number
  end: number
  label: string
}

const EMPTY_TRACK: KeystrokeTrack = { hasData: false, at: () => null }

export function buildKeystrokeTrack(events: RawEvent[]): KeystrokeTrack {
  const keys = events.filter((e): e is KeyEvent => e.type === 'key' && e.code != null)
  if (keys.length === 0) return EMPTY_TRACK

  const spans: Span[] = []
  // Accumulated plain-typing run; reset when a chord/special key interrupts.
  let run = ''
  let runLastT = -Infinity

  const push = (t: number, label: string): void => {
    const prev = spans[spans.length - 1]
    if (prev && prev.end > t) prev.end = t
    spans.push({ start: t, end: t + HOLD_SEC, label })
  }

  for (const e of keys) {
    const code = e.code!
    const mods = e.mods ?? 0
    const chordMods = mods & (MOD_CMD | MOD_OPTION | MOD_CTRL)
    const special = SPECIAL_LABELS[code]

    if (chordMods !== 0 || special !== undefined) {
      const key =
        special ?? (code === SPACE_CODE ? 'Space' : code === BACKSPACE_CODE ? '⌫' : KEY_LABELS[code])
      if (key === undefined) continue
      run = ''
      push(e.t, modSymbols(mods) + key)
      runLastT = -Infinity
      continue
    }

    // Plain typing: extend the current run or start a new one.
    if (e.t - runLastT > CHAIN_GAP_SEC) run = ''
    if (code === BACKSPACE_CODE) {
      if (run.length === 0) {
        push(e.t, '⌫')
        runLastT = -Infinity
        continue
      }
      run = run.slice(0, -1)
    } else {
      const char = code === SPACE_CODE ? ' ' : KEY_LABELS[code]
      if (char === undefined) continue
      run += char
    }
    runLastT = e.t
    const display = run.length > MAX_RUN_CHARS ? '…' + run.slice(-MAX_RUN_CHARS) : run
    if (display.trim().length === 0) continue
    push(e.t, display)
  }

  if (spans.length === 0) return EMPTY_TRACK

  return {
    hasData: true,
    at(t: number): KeystrokeDisplay | null {
      // Spans are ordered by start; find the last one covering t.
      let lo = 0
      let hi = spans.length - 1
      let idx = -1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (spans[mid].start <= t) {
          idx = mid
          lo = mid + 1
        } else {
          hi = mid - 1
        }
      }
      if (idx < 0) return null
      const span = spans[idx]
      if (t > span.end) return null
      const fadeIn = Math.min(1, (t - span.start) / FADE_IN_SEC)
      const fadeOut = Math.min(1, (span.end - t) / FADE_OUT_SEC)
      return { label: span.label, alpha: Math.min(fadeIn, fadeOut) }
    }
  }
}
