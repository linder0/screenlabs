import { useEffect, useRef, useState } from 'react'
import type { NotchFile, NotchProject, ProjectInfo } from '@shared/types'
import { formatTime } from '@/util/format'
import { cn } from '@/ui'
import { ChevronDownIcon } from '@/components/icons'
import appIcon from '@/assets/icon.png'

/** Room for the shadow-notch-drop (20px offset + 60px blur) below the open
 * dropdown, so the window includes it instead of clipping it. */
const SHADOW_PAD = 80

/**
 * The notch HUD renders in its own frameless, transparent, always-on-top window
 * pinned to the top-center of the primary display (around the MacBook camera
 * notch). The window hugs its content plus shadow margins; it's click-through
 * everywhere except the interactive rects tagged `data-notch-ui`, which the
 * resize effect publishes to the main process (see pollNotchCursor there).
 *
 * The pill shows the current project (published by the editor). Hovering it
 * expands a panel of the project's media files; clicking the name opens a
 * dropdown to switch which project the notch previews (without leaving the
 * notch); clicking the previewed project's name in the panel opens it in the
 * editor; clicking the app icon opens the home screen.
 */
export default function NotchHud(): React.JSX.Element {
  const [project, setProject] = useState<NotchProject | null>(null)
  const [hovered, setHovered] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [projectList, setProjectList] = useState<ProjectInfo[]>([])
  const [dropActive, setDropActive] = useState(false)
  // Force the files panel open briefly after a drop so the new media is
  // visible even once the pointer leaves the pill.
  const [revealFiles, setRevealFiles] = useState(false)
  const revealTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const contentRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLDivElement>(null)
  const projectRef = useRef(project)
  projectRef.current = project
  // Files panel shows on hover, while the switcher dropdown is open, while a
  // file drag hovers the pill, and for a moment after a drop.
  const filesExpanded = hovered || menuOpen || dropActive || revealFiles

  useEffect(() => {
    void window.notch.getProject().then(setProject)
    return window.notch.onProject(setProject)
  }, [])

  // Keep the window fitted to its content plus a generous shadow margin. The
  // margin doesn't block clicks: the window is click-through except over the
  // interactive rects published below, so shadows can bleed freely. The
  // wrapper has a fixed width, so only the height ever changes — growing
  // downward from the anchored top edge, which repaints without the flicker a
  // width change + recenter causes. Reported synchronously from the
  // ResizeObserver (same frame as layout) and deduped so the dropdown's height
  // transition doesn't spam identical bounds.
  useEffect(() => {
    const el = contentRef.current
    if (!el) return
    let lastW = 0
    let lastH = 0
    const report = (): void => {
      const base = el.getBoundingClientRect()
      let width = base.width
      let height = base.height
      // The switcher dropdown is absolutely positioned, so it doesn't grow the
      // content box — fold its extent in (plus shadow room) so the window
      // never clips it.
      const menu = menuRef.current
      if (menu) {
        const m = menu.getBoundingClientRect()
        width = Math.max(width, m.right - base.left)
        height = Math.max(height, m.bottom - base.top + SHADOW_PAD)
      }
      // Resize first, and never let anything below block it, or the fixed-width
      // wrapper overflows the window and `body { overflow: hidden }` clips the
      // shadows.
      if (width !== lastW || height !== lastH) {
        lastW = width
        lastH = height
        window.notch.resize(width, height)
      }
      // Only the UI rects capture the mouse; everything else in the window is
      // click-through. Published every layout pass so the main process always
      // hit-tests against current geometry. Optional-chained so a stale preload
      // (this API is newer than resize) can't break the resize above.
      window.notch.setUiRects?.(
        Array.from(document.querySelectorAll<HTMLElement>('[data-notch-ui]'))
          .map((n) => n.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0)
          .map((r) => ({ x: r.left, y: r.top, width: r.width, height: r.height }))
      )
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    if (menuRef.current) ro.observe(menuRef.current)
    return () => ro.disconnect()
  }, [])

  // Close the switcher when clicking anywhere outside the pill/dropdown —
  // elsewhere in the notch window (files panel, and the shadow margins, which
  // the backdrop below makes clickable) via pointerdown, or another app via
  // blur.
  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (e: PointerEvent): void => {
      if (pillRef.current && !pillRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    const onBlur = (): void => setMenuOpen(false)
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('blur', onBlur)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('blur', onBlur)
    }
  }, [menuOpen])

  const toggleMenu = (): void => {
    setMenuOpen((open) => {
      if (!open) void window.projects.list().then(setProjectList)
      return !open
    })
  }

  const openHome = (): void => {
    setMenuOpen(false)
    window.notch.showHome()
  }

  // Selecting from the dropdown only re-points the notch preview at that
  // project — it does NOT open the editor. Load the project's snapshot
  // (name + media) straight from disk so the pill and files panel reflect the
  // pick while staying in the notch.
  const selectProject = (folder: string): void => {
    setMenuOpen(false)
    void window.projects.open(folder).then((meta) => {
      if (!meta) return
      setProject({
        folder: meta.folder,
        name: meta.doc.name,
        files: meta.assets.map((a) => ({
          id: a.id,
          name: a.name,
          kind: a.kind,
          durationSec: a.durationSec,
          posterUrl: a.posterUrl ?? null
        }))
      })
    })
  }

  // Open the currently previewed project in the editor. Always route through
  // the editor; it ignores a folder that's already open, and the main process
  // shows/focuses the window either way.
  const openProject = (folder: string): void => {
    setMenuOpen(false)
    window.notch.openProject(folder)
  }

  // Accept files dropped anywhere on the notch window. Both dragover and drop
  // must be default-prevented for Chromium to accept the drag; the window
  // itself sits below the macOS drag layer (see createNotchWindow) so the
  // window server routes the drop here rather than to the app behind.
  useEffect(() => {
    const hasFiles = (e: DragEvent): boolean =>
      !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')
    const onDragOver = (e: DragEvent): void => {
      if (!hasFiles(e) || !projectRef.current) return
      e.preventDefault()
      e.dataTransfer!.dropEffect = 'copy'
      setDropActive(true)
    }
    const onDragLeave = (e: DragEvent): void => {
      if (e.relatedTarget === null) setDropActive(false)
    }
    const onDrop = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDropActive(false)
      if (!projectRef.current) return
      const paths = Array.from(e.dataTransfer!.files)
        .map((f) => {
          try {
            return window.media.getFilePath(f)
          } catch {
            return ''
          }
        })
        .filter(Boolean)
      if (paths.length === 0) return
      window.notch.importFiles(paths)
      setRevealFiles(true)
      clearTimeout(revealTimer.current)
      revealTimer.current = setTimeout(() => setRevealFiles(false), 3500)
    }
    document.addEventListener('dragover', onDragOver)
    document.addEventListener('dragleave', onDragLeave)
    document.addEventListener('drop', onDrop)
    return () => {
      document.removeEventListener('dragover', onDragOver)
      document.removeEventListener('dragleave', onDragLeave)
      document.removeEventListener('drop', onDrop)
      clearTimeout(revealTimer.current)
    }
  }, [])

  const files = project?.files ?? []

  return (
    <div className="flex justify-center select-none">
      {/* While the switcher is open, an interactive full-window backdrop makes
          the otherwise click-through shadow margins catch clicks, so tapping
          empty space dismisses the menu (via the outside-click handler above)
          instead of falling through to the app behind. Tagged data-notch-ui so
          the cursor poll keeps the window interactive over it; sits below the
          pill (z-20) and files panel (z-10) so those still receive their own
          clicks. */}
      {menuOpen && <div data-notch-ui className="fixed inset-0 z-0" aria-hidden />}
      {/* Content wrapper: the window is sized to exactly this element (measured
          above). Fixed width — wide enough for the files panel plus full
          shadow bleed — so opening the panel only grows the window taller,
          never wider (width changes recenter the window and flicker). The
          margins don't block clicks; only [data-notch-ui] rects do.
          `shrink-0` is REQUIRED: this is a flex item, and without it the
          fixed width shrinks to the current (narrower) window, so the resize
          effect measures the shrunk width and the window never grows — leaving
          the panel shadow clipped at the edge. `onMouseLeave` here collapses
          the panel, so moving between the pill and the panel keeps it open. */}
      <div
        ref={contentRef}
        className="flex w-[740px] shrink-0 flex-col items-center pt-1.5 pb-20"
        onMouseLeave={() => setHovered(false)}
      >
        {/* The pill. Clicking it drops the project switcher down *over* the
            files panel (absolutely positioned) rather than pushing it further
            down. Fixed width: the pill never grows/shrinks with the project
            name — names that are too wide are clipped. */}
        <div
          ref={pillRef}
          data-notch-ui
          className="relative z-20 w-[220px]"
          onMouseEnter={() => setHovered(true)}
        >
          <div
            className={cn(
              'flex items-center gap-0.5 rounded-[13px] border px-2 py-1 text-white backdrop-blur-xl transition-[background-color,border-radius,box-shadow] duration-150 ease-out',
              dropActive
                ? 'border-accent/70 bg-black/95 shadow-notch-pop'
                : menuOpen
                  ? 'rounded-b-none border-white/10 border-b-transparent bg-black/90 shadow-notch-drop'
                  : cn('border-white/10 shadow-notch-pop', filesExpanded ? 'bg-black/95' : 'bg-black/85')
            )}
          >
            {/* The icon doubles as the home button. */}
            <button
              type="button"
              onClick={openHome}
              className="shrink-0 cursor-pointer p-0.5 transition-transform duration-100 hover:scale-110"
              title="Open home"
              aria-label="Open home"
            >
              <img src={appIcon} alt="" className="h-4 w-4 rounded-[4px]" draggable={false} />
            </button>
            {/* Name + chevron toggle the project switcher. */}
            <button
              type="button"
              onClick={toggleMenu}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1.5 py-0.5 transition-colors duration-100 hover:bg-white/[0.08]"
              aria-expanded={menuOpen}
              title={project ? `${project.name} — click to switch projects` : 'Click to switch projects'}
            >
              <span className="min-w-0 flex-1 truncate text-left text-[11px] font-medium">
                {project ? project.name : 'No project open'}
              </span>
              <span
                className={cn(
                  'shrink-0 text-white/50 transition-transform duration-150 ease-out [&>svg]:block',
                  menuOpen && 'rotate-180'
                )}
                aria-hidden
              >
                <ChevronDownIcon size={12} />
              </span>
            </button>
          </div>

          {/* The project switcher: absolutely anchored to the pill's bottom so
              it overlays whatever is beneath (the files panel) instead of
              shifting it. The grid-rows 0fr→1fr trick animates the height
              smoothly; content mounts only while open so its rows replay the
              staggered cascade each time. */}
          <div
            ref={menuRef}
            data-notch-ui
            className={cn(
              'absolute top-full left-0 grid w-full overflow-hidden text-white transition-[grid-template-rows] duration-150 ease-out',
              menuOpen &&
                'rounded-b-[13px] border border-t-0 border-white/10 bg-black/90 shadow-notch-drop backdrop-blur-xl'
            )}
            style={{ gridTemplateRows: menuOpen ? '1fr' : '0fr' }}
          >
            <div className="min-h-0">
              {menuOpen && (
                <div className="max-h-[320px] overflow-y-auto px-1.5 pt-0.5 pb-1.5">
                  {projectList.length === 0 ? (
                    <NotchRow index={0}>
                      <div className="px-2 py-2 text-[11px] text-white/40">No projects yet.</div>
                    </NotchRow>
                  ) : (
                    projectList.map((p, i) => {
                      const current = project?.folder === p.folder
                      return (
                        <NotchRow key={p.folder} index={i}>
                          <MenuItem onSelect={() => selectProject(p.folder)}>
                            <span className="min-w-0 flex-1">
                              <span className={cn('block truncate', current ? 'font-semibold' : 'font-medium')}>
                                {p.name}
                              </span>
                              <span className="block text-[10px] text-white/40">
                                {p.clipCount} clip{p.clipCount === 1 ? '' : 's'}
                                {p.durationSec > 0 ? ` · ${formatTime(p.durationSec)}` : ''}
                              </span>
                            </span>
                          </MenuItem>
                        </NotchRow>
                      )
                    })
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* The panel: the current project's media, revealed on hover and kept
            visible while the switcher dropdown is open. Only mounted while
            expanded so the (content-fitted) window stays pill-sized otherwise. */}
        {filesExpanded && (
          <div data-notch-ui className="relative z-10 pt-1.5 pb-8" onMouseEnter={() => setHovered(true)}>
            <div
              className={cn(
                'relative w-[540px] animate-widget-pop overflow-hidden rounded-2xl border border-white/10 bg-black/85 text-white shadow-notch-drop backdrop-blur-2xl transition-[filter] duration-150 ease-out',
                // Dim the card in sync with the switcher dropping down over it.
                menuOpen && 'brightness-[0.55]'
              )}
            >
              <div className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-1">
                {project ? (
                  <button
                    type="button"
                    onClick={() => openProject(project.folder)}
                    className="min-w-0 cursor-pointer truncate rounded text-left text-[12px] font-semibold transition-colors hover:text-accent"
                    title={`${project.name} — open in editor`}
                  >
                    {project.name}
                  </button>
                ) : (
                  <span className="truncate text-[12px] font-semibold">No project open</span>
                )}
                <span className="shrink-0 text-[10px] tracking-[0.06em] text-white/40 uppercase">
                  {files.length} {files.length === 1 ? 'file' : 'files'}
                </span>
              </div>

              {files.length === 0 ? (
                <div className="px-4 py-8 text-center text-[11.5px] leading-relaxed text-white/45">
                  {project
                    ? 'No media in this project yet. Record or drop files into the editor.'
                    : 'Open a project in the editor to see its files here.'}
                </div>
              ) : (
                /* One row tall, then scroll: 4 (pt) + ~117 (card) + 12 (pb) ends
                   just before the second row's thumbnails start. */
                <div className="grid max-h-[133px] grid-cols-3 gap-2 overflow-y-auto px-3 pt-1 pb-3">
                  {files.map((file) => (
                    <FileCard key={file.id} file={file} onOpen={() => openProject(project!.folder)} />
                  ))}
                </div>
              )}

              {/* Drop hint: darkens the pane while a file drag hovers the notch. */}
              <div
                className={cn(
                  'pointer-events-none absolute inset-0 flex items-center justify-center bg-black/70 transition-opacity duration-150',
                  dropActive ? 'opacity-100' : 'opacity-0'
                )}
                aria-hidden={!dropActive}
              >
                <div className="flex flex-col items-center gap-1">
                  <span className="text-[12.5px] font-medium text-white">Drop files to add them</span>
                  <span className="text-[10.5px] text-white/50">
                    {project ? `Adds to “${project.name}”` : 'Open a project first'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** Wraps a dropdown row with the staggered fade/slide-in cascade. */
function NotchRow({ index, children }: { index: number; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="animate-notch-item" style={{ animationDelay: `${index * 20}ms` }}>
      {children}
    </div>
  )
}

function MenuItem({ onSelect, children }: { onSelect: () => void; children: React.ReactNode }): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] transition-colors hover:bg-white/[0.08]"
    >
      {children}
    </button>
  )
}

function FileCard({ file, onOpen }: { file: NotchFile; onOpen: () => void }): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex cursor-pointer flex-col gap-1 rounded-lg p-1 text-left transition-colors hover:bg-white/[0.06]"
      title={`${file.name} — open in editor`}
    >
      <div className="relative aspect-video w-full overflow-hidden rounded-md border border-white/10 bg-white/[0.04]">
        {file.posterUrl ? (
          <img src={file.posterUrl} alt={file.name} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[9px] tracking-[0.08em] text-white/35 uppercase">
            {file.kind}
          </div>
        )}
        {file.durationSec > 0 && (
          <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 py-px text-[9px] tabular-nums text-white">
            {formatTime(file.durationSec)}
          </span>
        )}
      </div>
      <span className="truncate text-[10.5px] text-white/70 group-hover:text-white">{file.name}</span>
    </button>
  )
}
