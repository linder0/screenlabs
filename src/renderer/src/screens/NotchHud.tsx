import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { AssetKind, NotchFile, NotchProject, ProjectInfo } from '@shared/types'
import { formatTime } from '@/util/format'
import { cn } from '@/ui'
import { ChevronDownIcon, FilmIcon, ImageIcon, RecordIcon } from '@/components/icons'
import appIcon from '@/assets/icon.png'

/** Room for the shadow-notch-drop (20px offset + 60px blur) below the open
 * dropdown, so the window includes it instead of clipping it. */
const SHADOW_PAD = 80

/** How the files panel is ordered. `project.files` arrives in add order (oldest
 * first), so "added" sorts just walk/reverse that order. */
type SortMode = 'added-desc' | 'added-asc' | 'name-asc' | 'name-desc' | 'type'

const SORT_OPTIONS: { value: SortMode; label: string }[] = [
  { value: 'added-desc', label: 'Newest first' },
  { value: 'added-asc', label: 'Oldest first' },
  { value: 'name-asc', label: 'Name (A–Z)' },
  { value: 'name-desc', label: 'Name (Z–A)' },
  { value: 'type', label: 'File type' }
]

function sortFiles(files: NotchFile[], mode: SortMode): NotchFile[] {
  const arr = [...files]
  switch (mode) {
    case 'added-asc':
      return arr
    case 'added-desc':
      return arr.reverse()
    case 'name-asc':
      return arr.sort((a, b) => a.name.localeCompare(b.name))
    case 'name-desc':
      return arr.sort((a, b) => b.name.localeCompare(a.name))
    case 'type':
      return arr.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
    default:
      return arr
  }
}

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
  const [sortMode, setSortMode] = useState<SortMode>('added-desc')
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

  // Pressing anywhere in the notch can make the app frontmost, which would
  // otherwise trip the main-process activation handler and surface the editor
  // window. Tell main we're the ones being clicked so it suppresses that — the
  // pill only ever opens its own dropdown. Explicit "open in editor" clicks
  // (files-panel name, app icon) still open the window via their own IPC, which
  // shows the window directly and doesn't rely on activation. Capture phase +
  // pointerdown so the signal lands before the OS activation propagates.
  useEffect(() => {
    const onDown = (): void => window.notch.notifyInteraction?.()
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [])

  // Publish the window-relative rects of every interactive [data-notch-ui]
  // element. The main-process cursor poll hit-tests these to toggle click-through
  // during native file drags (when no mousemove is delivered). CRUCIAL: this must
  // run whenever the interactive DOM changes — not just on resize. The notch is a
  // deliberately CONSTANT size, so expanding/collapsing the files pane or opening
  // the switcher changes which regions are interactive WITHOUT any resize. If the
  // rects aren't republished then, the poll keeps using stale geometry — which is
  // exactly what let the (collapsed, invisible) pane keep eating clicks meant for
  // apps behind, and made a freshly-shown pane un-clickable.
  const publishRects = useCallback(() => {
    window.notch.setUiRects?.(
      Array.from(document.querySelectorAll<HTMLElement>('[data-notch-ui]'))
        .map((n) => n.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0)
        .map((r) => ({ x: r.left, y: r.top, width: r.width, height: r.height }))
    )
  }, [])

  // The primary, latency-free click-through driver: hit-test the live DOM on
  // every forwarded mousemove (the window forwards mousemove even while
  // click-through) and tell main whether the pointer is over an interactive part
  // of the notch. Because it reads the real DOM (respecting pointer-events:none
  // on the idle pane) it can never go stale, so it fixes both "can't click behind
  // the invisible pane" and "can't click in the pane" without depending on React
  // hover state. The rect poll in main remains the fallback for native drags.
  //
  // We deliberately do NOT dedupe locally: main also drives interactivity from
  // its cursor poll (for drags), and a local dedupe memory here would drift out
  // of sync with main's actual state — leaving the window click-through right
  // when you click a dropdown item, so the click falls through to the editor
  // behind. Re-asserting the true state every move keeps main correct at click
  // time; main dedupes the actual OS call, so this stays cheap.
  useEffect(() => {
    const onMove = (e: MouseEvent): void => {
      const el = document.elementFromPoint(e.clientX, e.clientY)
      window.notch.setInteractive?.(!!el?.closest('[data-notch-ui]'))
    }
    window.addEventListener('mousemove', onMove)
    return () => window.removeEventListener('mousemove', onMove)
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
      // Republish the interactive rects every layout pass so the drag-time cursor
      // poll always hit-tests against current geometry.
      publishRects()
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    if (menuRef.current) ro.observe(menuRef.current)
    // The content wrapper is a fixed width, so the ResizeObserver never fires
    // when only the *viewport* changes — which is exactly what happens when the
    // main process grows the window from its default width to fit the content.
    // Without this, the published UI rects stay measured against the initial
    // (narrow) viewport, so the centered content is offset and the cursor
    // hit-test misses the pill/panel. Re-measure on every viewport resize.
    window.addEventListener('resize', report)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', report)
    }
  }, [publishRects])

  // Republish rects the moment the interactive DOM changes but the window size
  // does NOT — pane expand/collapse, switcher open/close, drop-hint. These don't
  // trip the ResizeObserver (constant window size), so without this the poll
  // would keep hit-testing stale rects. Runs in a layout effect so it fires after
  // the DOM (and its [data-notch-ui] attributes) has updated but before paint.
  useLayoutEffect(() => {
    publishRects()
  }, [filesExpanded, menuOpen, dropActive, project, publishRects])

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
  const sortedFiles = useMemo(() => sortFiles(files, sortMode), [files, sortMode])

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
          the panel shadow clipped at the edge. Hover collapse lives on the inner
          group below (not here), so the wide shadow margin doesn't keep the
          panel open after the pointer has left the visible pill/panel.
          `min-h` is the vertical counterpart to the fixed width: it reserves the
          TALLEST state (the switcher dropdown, which is taller than the files
          panel) at all times, so opening the switcher never grows the window.
          A window resize is exactly what makes macOS re-clamp a non-activating
          panel's top edge and visibly shift the pill (same root cause the
          always-mounted panel below fixed for hover) — a constant size removes
          it entirely. */}
      <div
        ref={contentRef}
        className="flex min-h-[480px] w-[740px] shrink-0 flex-col items-center pt-1.5 pb-20"
      >
        {/* Hover group: hugs only the visible pill + panel so the panel
            collapses the instant the pointer leaves them, rather than after
            crossing the wide, invisible shadow-margin padding on the wrapper
            above. Only `onMouseLeave` lives here (collapse); OPENING is driven
            solely by the pill's own `onMouseEnter`. The panel is always mounted
            and reserves its (tall) height, but is `pointer-events-none` while
            idle — and because the notch window forwards mousemove even where
            it's click-through, a group-level `onMouseEnter` would fire from that
            empty reserved space below the pill and pop the pane open without the
            pill ever being hovered. Once expanded, the panel keeps itself open
            via its own `onMouseEnter`. */}
        <div
          className="flex flex-col items-center"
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
            visible while the switcher dropdown is open. Always mounted (its
            visibility is toggled with opacity, not mount/unmount) so it
            permanently reserves its height in the window. That keeps the notch
            window a CONSTANT size across hover — hovering the pill never triggers
            an OS window resize, which on some menu-bar/notch configurations would
            reposition the whole window and make the pill appear to shift. The
            reserved space is transparent and click-through when idle (no
            `data-notch-ui`, `pointer-events-none`), so it stays invisible and
            never eats clicks meant for apps behind. */}
        <div
          data-notch-ui={filesExpanded ? '' : undefined}
          aria-hidden={!filesExpanded}
          className={cn(
            'relative z-10 pt-1.5 pb-2 transition-[opacity,transform] duration-150 ease-out',
            filesExpanded ? 'opacity-100' : 'pointer-events-none translate-y-1 opacity-0'
          )}
          onMouseEnter={() => setHovered(true)}
        >
          <div
            className={cn(
              // No overflow-hidden: the sort dropdown menu opens downward from the
              // header and must be able to escape the card (which can be shorter
              // than the menu when there are few files). Children that need
              // clipping to the rounded corners handle it themselves (the drop
              // hint below is rounded to match).
              'relative w-[540px] rounded-2xl border border-white/10 bg-black/85 text-white shadow-notch-drop backdrop-blur-2xl transition-[filter] duration-150 ease-out',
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
                {files.length > 0 && <SortDropdown value={sortMode} onChange={setSortMode} />}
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
                  {sortedFiles.map((file) => (
                    <FileCard key={file.id} file={file} onOpen={() => openProject(project!.folder)} />
                  ))}
                </div>
              )}

              {/* Drop hint: darkens the pane while a file drag hovers the notch. */}
              <div
                className={cn(
                  'pointer-events-none absolute inset-0 flex items-center justify-center rounded-2xl bg-black/70 transition-opacity duration-150',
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
        </div>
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
      <span className="flex min-w-0 items-center gap-1 text-[10.5px] text-white/70 group-hover:text-white">
        <span className="shrink-0 text-white/45 group-hover:text-white/70 [&>svg]:block">
          <FileTypeIcon kind={file.kind} />
        </span>
        <span className="truncate">{file.name}</span>
      </span>
    </button>
  )
}

/** Files-panel sort picker, styled to match the notch pill / project switcher. */
function SortDropdown({
  value,
  onChange
}: {
  value: SortMode
  onChange: (v: SortMode) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const current = SORT_OPTIONS.find((o) => o.value === value) ?? SORT_OPTIONS[0]

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  return (
    <div ref={ref} data-notch-ui className="relative z-30 shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title="Sort files"
        className={cn(
          'flex cursor-pointer items-center gap-1 rounded-[10px] border border-white/10 py-1 pr-1.5 pl-2 text-[10px] font-medium tracking-[0.04em] text-white/60 uppercase shadow-notch-pop backdrop-blur-xl transition-colors',
          open ? 'bg-black/95 text-white/85' : 'bg-black/85 hover:bg-black/95 hover:text-white/85'
        )}
      >
        <span className="whitespace-nowrap">{current.label}</span>
        <span
          className={cn('text-white/40 transition-transform duration-150 ease-out [&>svg]:block', open && 'rotate-180')}
        >
          <ChevronDownIcon size={10} />
        </span>
      </button>
      {open && (
        <div
          data-notch-ui
          className="absolute top-full right-0 mt-1 w-max min-w-[128px] rounded-xl border border-white/10 bg-black/90 p-1 shadow-notch-drop backdrop-blur-xl"
        >
          {SORT_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => {
                onChange(o.value)
                setOpen(false)
              }}
              className={cn(
                'flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-1 text-left text-[11px] transition-colors hover:bg-white/[0.08]',
                o.value === value ? 'font-semibold text-white' : 'text-white/70'
              )}
            >
              <span>{o.label}</span>
              {o.value === value && <span className="text-accent">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Small glyph indicating a file's media type, shown before its name. */
function FileTypeIcon({ kind }: { kind: AssetKind }): React.JSX.Element {
  if (kind === 'image') return <ImageIcon size={11} />
  if (kind === 'recording') return <RecordIcon size={11} />
  return <FilmIcon size={11} />
}
