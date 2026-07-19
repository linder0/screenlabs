import { useEffect, useRef } from 'react'
import { CloseIcon } from '@/components/icons'

/**
 * Floating program monitor for the live output stream: plays the clean
 * captureStream frames (what a livestream sink would broadcast) so the user
 * can verify the program feed — or window-capture it into OBS & co. Purely a
 * viewer; the stream itself comes from useLiveOutput.
 */
export default function LiveMonitor({
  stream,
  onClose
}: {
  stream: MediaStream
  onClose: () => void
}): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.srcObject = stream
    void video.play().catch(() => {})
    return () => {
      video.srcObject = null
    }
  }, [stream])

  return (
    <div className="absolute right-3 bottom-14 z-40 w-[280px] overflow-hidden rounded-xl border border-border bg-panel/95 shadow-menu backdrop-blur-xl">
      <div className="flex items-center justify-between px-2.5 py-1.5">
        <span className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.08em] uppercase">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-danger" />
          Program
        </span>
        <button
          type="button"
          className="flex h-5 w-5 cursor-pointer items-center justify-center rounded text-fg-dim transition-colors hover:bg-white/[0.08] hover:text-fg"
          onClick={onClose}
          title="Stop live output"
          aria-label="Stop live output"
        >
          <CloseIcon size={12} />
        </button>
      </div>
      <video ref={videoRef} muted playsInline className="block aspect-video w-full bg-black object-contain" />
    </div>
  )
}
