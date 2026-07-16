interface WaveformLaneProps {
  peaks: number[]
}

/** Build a symmetric filled waveform path in a 0..N by 0..100 viewBox. */
function buildPath(peaks: number[]): string {
  const mid = 50
  const amp = 46
  let d = `M 0 ${mid}`
  for (let i = 0; i < peaks.length; i++) d += ` L ${i} ${(mid - peaks[i] * amp).toFixed(2)}`
  for (let i = peaks.length - 1; i >= 0; i--) d += ` L ${i} ${(mid + peaks[i] * amp).toFixed(2)}`
  return `${d} Z`
}

/**
 * The audio waveform lane. Renders precomputed peaks as an SVG that stretches to
 * the lane width (preserveAspectRatio none), so it stays aligned with the ruler
 * at any timeline zoom.
 */
export default function WaveformLane({ peaks }: WaveformLaneProps): React.JSX.Element {
  return (
    <div className="relative h-10 w-full overflow-hidden rounded-lg border border-border bg-panel-2">
      {peaks.length > 1 && (
        <svg
          className="block h-full w-full"
          viewBox={`0 0 ${peaks.length - 1} 100`}
          preserveAspectRatio="none"
          aria-hidden
        >
          <path className="[fill:rgba(124,92,255,0.55)]" d={buildPath(peaks)} />
        </svg>
      )}
    </div>
  )
}
