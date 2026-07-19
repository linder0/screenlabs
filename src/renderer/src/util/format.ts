/** Formats seconds as mm:ss. */
export function formatTime(seconds: number): string {
  const s = Math.max(0, seconds)
  const mm = String(Math.floor(s / 60)).padStart(2, '0')
  const ss = String(Math.floor(s % 60)).padStart(2, '0')
  return `${mm}:${ss}`
}

/** Formats a clip/project length as `m:ss`, or an em dash when there is none. */
export function formatDuration(sec: number): string {
  if (!sec || sec < 0) return '—'
  const total = Math.round(sec)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}
