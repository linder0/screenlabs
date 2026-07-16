/** Shared inline SVG icons. Stroke uses currentColor so callers control color. */

interface IconProps {
  size?: number
}

function svg(size: number, children: React.ReactNode, extra?: React.SVGProps<SVGSVGElement>): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7" {...extra}>
      {children}
    </svg>
  )
}

export const DisplayIcon = ({ size = 20 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </>
  )

export const WindowIcon = ({ size = 20 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 8h18" />
    </>
  )

export const AreaIcon = ({ size = 20 }: IconProps): React.JSX.Element =>
  svg(size, <rect x="4" y="4" width="16" height="16" rx="2" />, { strokeDasharray: '3 2.5' })

export const DeviceIcon = ({ size = 20 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <rect x="7" y="3" width="10" height="18" rx="2" />
      <path d="M11 18h2" />
    </>
  )

export const CameraIcon = ({ size = 16 }: IconProps): React.JSX.Element =>
  svg(size, <path d="M4 7h10v10H4zM14 10l6-3v10l-6-3" />)

export const MicIcon = ({ size = 16 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </>
  )

export const AudioIcon = ({ size = 16 }: IconProps): React.JSX.Element =>
  svg(size, <path d="M4 9v6h4l5 4V5L8 9H4zM16 9a3 3 0 0 1 0 6" />)

/* Inspector tab icons */

export const BgIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <path d="M3 15l5-4 4 3 3-2 6 4" />
    </>
  )

export const FrameIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(size, <rect x="5" y="5" width="14" height="14" rx="3" />)

export const ApertureIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  )

export const CursorIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(size, <path d="M5 3l7 17 2.5-6.5L21 11z" />, { strokeLinejoin: 'round' })

export const CaptionsIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <path d="M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H9l-4 4v-4H5a1 1 0 0 1-1-1z" strokeLinejoin="round" />
      <path d="M8 8h8M8 11h5" strokeLinecap="round" />
    </>
  )

export const MotionIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <circle cx="6" cy="17" r="2.3" />
      <circle cx="18" cy="7" r="2.3" />
      <path d="M7.7 15.3 16.3 8.7" strokeLinecap="round" />
    </>
  )

export const ExportIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(size, <path d="M12 15V4M8 8l4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />, {
    strokeLinecap: 'round'
  })

/* Header icons */

export const FolderIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(size, <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />, {
    strokeLinejoin: 'round'
  })

export const UndoIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(size, <path d="M9 7L4 12l5 5M4 12h11a5 5 0 0 1 0 10h-1" />, {
    strokeLinecap: 'round',
    strokeLinejoin: 'round'
  })

export const RedoIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(size, <path d="M15 7l5 5-5 5M20 12H9a5 5 0 0 0 0 10h1" />, {
    strokeLinecap: 'round',
    strokeLinejoin: 'round'
  })

/* Preview toolbar icons */

export const AspectIcon = ({ size = 16 }: IconProps): React.JSX.Element =>
  svg(size, <rect x="3" y="6" width="18" height="12" rx="2" />)

export const ChevronDownIcon = ({ size = 14 }: IconProps): React.JSX.Element =>
  svg(size, <path d="M6 9l6 6 6-6" />, { strokeLinecap: 'round', strokeLinejoin: 'round' })

export const CropIcon = ({ size = 16 }: IconProps): React.JSX.Element =>
  svg(size, <path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14" />, {
    strokeLinecap: 'round',
    strokeLinejoin: 'round'
  })

export const MaskIcon = ({ size = 16 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M9.5 12h5M12 9.5v5" strokeLinecap="round" />
    </>
  )

/* Home / start screen icons */

export const RecordIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" />
    </>
  )

export const PlusWindowIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 8h18M12 12v5M9.5 14.5h5" strokeLinecap="round" />
    </>
  )

export const TrashIcon = ({ size = 16 }: IconProps): React.JSX.Element =>
  svg(size, <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" />, {
    strokeLinecap: 'round',
    strokeLinejoin: 'round'
  })

export const BackIcon = ({ size = 20 }: IconProps): React.JSX.Element =>
  svg(size, <path d="M14 6l-6 6 6 6" />, { strokeLinecap: 'round', strokeLinejoin: 'round' })

export const GridIcon = ({ size = 15 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </>
  )

export const ListIcon = ({ size = 15 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <path d="M8 6h12M8 12h12M8 18h12" strokeLinecap="round" />
      <path d="M4 6h.01M4 12h.01M4 18h.01" strokeLinecap="round" strokeWidth="2.4" />
    </>
  )

export const ClockIcon = ({ size = 14 }: IconProps): React.JSX.Element =>
  svg(
    size,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" strokeLinecap="round" strokeLinejoin="round" />
    </>
  )
