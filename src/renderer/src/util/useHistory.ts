import { useCallback, useState } from 'react'

interface HistoryState<T> {
  past: T[]
  present: T
  future: T[]
}

export interface History<T> {
  present: T
  /** Replace the present value, pushing the previous one onto the undo stack. */
  update: (next: T | ((prev: T) => T)) => void
  undo: () => void
  redo: () => void
  /** Replace the present and clear all history (e.g. on loading a new document). */
  reset: (value: T) => void
  canUndo: boolean
  canRedo: boolean
}

/**
 * Minimal undo/redo history for a single value. Any `update` becomes an
 * undoable step; `reset` starts a fresh timeline. Kept generic so it can wrap
 * any editor state (here: `{ style, zooms }`).
 */
export function useHistory<T>(initial: T): History<T> {
  const [state, setState] = useState<HistoryState<T>>({ past: [], present: initial, future: [] })

  const update = useCallback((next: T | ((prev: T) => T)): void => {
    setState((s) => {
      const value = typeof next === 'function' ? (next as (prev: T) => T)(s.present) : next
      if (value === s.present) return s
      return { past: [...s.past, s.present], present: value, future: [] }
    })
  }, [])

  const undo = useCallback((): void => {
    setState((s) =>
      s.past.length === 0
        ? s
        : {
            past: s.past.slice(0, -1),
            present: s.past[s.past.length - 1],
            future: [s.present, ...s.future]
          }
    )
  }, [])

  const redo = useCallback((): void => {
    setState((s) =>
      s.future.length === 0
        ? s
        : { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) }
    )
  }, [])

  const reset = useCallback((value: T): void => {
    setState({ past: [], present: value, future: [] })
  }, [])

  return {
    present: state.present,
    update,
    undo,
    redo,
    reset,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0
  }
}
