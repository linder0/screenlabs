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

export const ExportIcon = ({ size = 18 }: IconProps): React.JSX.Element =>
  svg(size, <path d="M12 15V4M8 8l4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />, {
    strokeLinecap: 'round'
  })
