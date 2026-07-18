import type { LoadedAsset } from '@shared/types'
import { formatTime } from '@/util/format'

const kindLabel = (asset: LoadedAsset): string => {
  if (asset.kind === 'recording') return 'Recording'
  if (asset.kind === 'image') return 'Image'
  return 'Video'
}

/** Focused source-media viewer shown in place of the composed project canvas. */
export default function FilePreview({ asset }: { asset: LoadedAsset }): React.JSX.Element {
  const details = [
    kindLabel(asset),
    asset.width > 0 && asset.height > 0 ? `${asset.width} × ${asset.height}` : null,
    asset.durationSec > 0 ? formatTime(asset.durationSec) : null
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <section
      className="absolute inset-0 flex min-h-0 items-center justify-center overflow-hidden"
      aria-label={`File preview: ${asset.name}`}
    >
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-center justify-between gap-4 px-1 py-1">
        <div className="min-w-0 truncate text-[11px] font-medium text-fg">{asset.name}</div>
        <div className="flex-shrink-0 text-[9px] text-fg-dim tabular-nums">{details}</div>
      </div>
      {asset.kind === 'image' ? (
        <img
          key={asset.id}
          src={asset.url}
          alt={asset.name}
          draggable={false}
          className="max-h-full max-w-full object-contain"
        />
      ) : (
        <video
          key={asset.id}
          src={asset.url}
          poster={asset.posterUrl}
          controls
          playsInline
          preload="metadata"
          className="max-h-full max-w-full object-contain"
        />
      )}
    </section>
  )
}
