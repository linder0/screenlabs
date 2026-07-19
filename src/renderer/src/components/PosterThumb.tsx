import { useEffect, useState } from 'react'
import type { AssetKind } from '@shared/types'
import { ensurePoster } from '@/util/posters'
import { MicIcon } from '@/components/icons'
import { cn } from '@/ui'

/**
 * A media thumbnail rendered as a static image. If no cached poster exists yet
 * it is generated through the serial poster queue — never by mounting a live
 * <video>, which would pile decoders onto the media pipeline and destabilize it.
 */
export default function PosterThumb({
  id,
  kind,
  source,
  projectFolder,
  videoUrl,
  posterUrl,
  alt,
  className
}: {
  id?: string
  kind: AssetKind
  source: string
  projectFolder?: string
  /** media:// URL of the underlying video (unused for images). */
  videoUrl: string | null
  /** Cached poster URL, if the caller already knows one. */
  posterUrl: string | null | undefined
  alt: string
  className?: string
}): React.JSX.Element {
  const [url, setUrl] = useState<string | null>(posterUrl ?? (kind === 'image' ? videoUrl : null))

  useEffect(() => {
    if (url || !videoUrl || kind === 'image' || kind === 'audio') return
    let active = true
    void ensurePoster({ id, kind, source, projectFolder, videoUrl }).then((generated) => {
      if (active && generated) setUrl(generated)
    })
    return () => {
      active = false
    }
  }, [url, id, kind, source, projectFolder, videoUrl])

  if (!url) {
    if (kind === 'audio') {
      return (
        <div
          className={cn('flex items-center justify-center bg-[#2f2a44] text-fg-dim', className)}
          aria-label={alt}
        >
          <MicIcon size={14} />
        </div>
      )
    }
    return <div className={cn('bg-panel-2', className)} aria-label={alt} />
  }
  return <img src={url} alt={alt} className={cn('object-cover', className)} draggable={false} />
}
