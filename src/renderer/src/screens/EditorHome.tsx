import { useCallback, useEffect, useState } from 'react'
import type { ProjectInfo, ProjectMeta, RecordingInfo } from '@shared/types'
import PosterThumb from '@/components/PosterThumb'
import Titlebar from '@/components/Titlebar'
import {
  ClockIcon,
  FilmIcon,
  FolderIcon,
  GridIcon,
  ListIcon,
  PlusWindowIcon,
  RecordIcon,
  TrashIcon
} from '@/components/icons'
import { Badge, cn, ConfirmDialog, Kbd } from '@/ui'

type ViewMode = 'grid' | 'list'
type PendingDelete =
  | { kind: 'project'; item: ProjectInfo }
  | { kind: 'recording'; item: RecordingInfo }
const VIEW_KEY = 'home.recentView'

function formatDuration(sec: number): string {
  if (!sec || sec < 0) return '—'
  const total = Math.round(sec)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function formatDate(ms: number): string {
  const d = new Date(ms)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (sameDay) return `Today ${time}`
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${time}`
}

export default function EditorHome({
  onOpen
}: {
  onOpen: (project: ProjectMeta) => void
}): React.JSX.Element {
  const [projects, setProjects] = useState<ProjectInfo[]>([])
  const [recordings, setRecordings] = useState<RecordingInfo[]>([])
  const [busy, setBusy] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null)
  const [view, setView] = useState<ViewMode>(() =>
    localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'
  )

  const setViewMode = useCallback((next: ViewMode) => {
    setView(next)
    localStorage.setItem(VIEW_KEY, next)
  }, [])

  const refresh = useCallback(() => {
    void window.projects.list().then(setProjects)
    void window.recorder.listRecordings().then(setRecordings)
  }, [])

  useEffect(() => {
    refresh()
    // Re-scan whenever the window regains focus (e.g. after recording).
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  const openProject = useCallback(
    async (folder: string) => {
      if (busy) return
      setBusy(true)
      try {
        const meta = await window.projects.open(folder)
        if (meta) onOpen(meta)
      } finally {
        setBusy(false)
      }
    },
    [busy, onOpen]
  )

  /** Open a recording's project, reusing the existing one if it has been opened
   * before so edits (zoom timestamps, trims) aren't lost to a fresh duplicate. */
  const openRecording = useCallback(
    async (folder: string) => {
      if (busy) return
      setBusy(true)
      try {
        const meta = await window.projects.openForRecording(folder)
        onOpen(meta)
      } finally {
        setBusy(false)
      }
    },
    [busy, onOpen]
  )

  const openDialog = useCallback(async () => {
    if (busy) return
    setBusy(true)
    try {
      const rec = await window.recorder.openRecordingDialog()
      if (rec) {
        const meta = await window.projects.openForRecording(rec.folder)
        onOpen(meta)
      }
    } finally {
      setBusy(false)
    }
  }, [busy, onOpen])

  const requestProjectDelete = useCallback((e: React.MouseEvent, item: ProjectInfo) => {
    e.stopPropagation()
    setPendingDelete({ kind: 'project', item })
  }, [])

  const requestRecordingDelete = useCallback((e: React.MouseEvent, item: RecordingInfo) => {
    e.stopPropagation()
    setPendingDelete({ kind: 'recording', item })
  }, [])

  const confirmDelete = useCallback(async () => {
    if (!pendingDelete || busy) return
    setBusy(true)
    try {
      if (pendingDelete.kind === 'project') {
        const ok = await window.projects.delete(pendingDelete.item.folder)
        if (ok) setProjects((prev) => prev.filter((project) => project.folder !== pendingDelete.item.folder))
      } else {
        const ok = await window.recorder.deleteRecording(pendingDelete.item.folder)
        if (ok) setRecordings((prev) => prev.filter((recording) => recording.folder !== pendingDelete.item.folder))
      }
      setPendingDelete(null)
    } finally {
      setBusy(false)
    }
  }, [busy, pendingDelete])

  return (
    <>
      <Titlebar title="Screen Studio Dupe" />
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-10 pt-16 pb-16">
        <div className="flex w-full max-w-[760px] flex-col">
          {/* Hero */}
          <div className="flex flex-col items-center text-center">
            <h1 className="text-[21px] font-semibold tracking-[-0.01em] text-fg">
              Screen Studio Dupe
            </h1>
            <p className="mt-1.5 text-[13px] text-fg-dim">
              An opinionated cinematography engine for UI.
            </p>
          </div>

          {/* Primary actions — minimal Cursor-style cards */}
          <div className="mt-9 grid grid-cols-3 gap-3">
            <ActionCard
              icon={<RecordIcon size={18} />}
              label="New Recording"
              hint="⌘N"
              accent
              onClick={() => window.recorder.newRecording()}
            />
            <ActionCard
              icon={<FolderIcon size={18} />}
              label="Open…"
              hint="Existing recording"
              disabled={busy}
              onClick={openDialog}
            />
            <ActionCard
              icon={<PlusWindowIcon size={18} />}
              label="New Window"
              hint="Fresh workspace"
              onClick={() => window.recorder.newWindow()}
            />
          </div>

          {/* Projects */}
          <div className="mt-12 flex items-center justify-between">
            <div className="flex items-center gap-2 text-[13px] font-medium text-fg-dim">
              <FilmIcon size={14} />
              <span>Projects</span>
              {projects.length > 0 && <Badge className="normal-case">{projects.length}</Badge>}
            </div>
            {projects.length > 0 && (
              <div className="flex items-center gap-0.5 rounded-[9px] border border-border bg-panel p-0.5">
                <ViewToggle active={view === 'grid'} label="Grid view" onClick={() => setViewMode('grid')}>
                  <GridIcon />
                </ViewToggle>
                <ViewToggle active={view === 'list'} label="List view" onClick={() => setViewMode('list')}>
                  <ListIcon />
                </ViewToggle>
              </div>
            )}
          </div>

          <div className="mt-2">
            {projects.length === 0 ? (
              <div className="rounded-[14px] border border-dashed border-border py-10 text-center leading-[1.7] text-fg-dim">
                <p>No projects yet.</p>
                <p className="text-xs opacity-[0.85]">
                  Press <Kbd>⌘N</Kbd> to record — every recording opens as a project you can stitch more clips into.
                </p>
              </div>
            ) : view === 'grid' ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
                {projects.map((p) => (
                  <ProjectCard
                    key={p.folder}
                    project={p}
                    disabled={busy}
                    onOpen={() => void openProject(p.folder)}
                    onDelete={(e) => requestProjectDelete(e, p)}
                  />
                ))}
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                {projects.map((p) => (
                  <ProjectRow
                    key={p.folder}
                    project={p}
                    disabled={busy}
                    onOpen={() => void openProject(p.folder)}
                    onDelete={(e) => requestProjectDelete(e, p)}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Raw recordings (open one to start a project from it) */}
          {recordings.length > 0 && (
            <>
              <div className="mt-12 flex items-center gap-2 text-[13px] font-medium text-fg-dim">
                <RecordIcon size={14} />
                <span>Recordings</span>
                <Badge className="normal-case">{recordings.length}</Badge>
              </div>
              <div className="mt-2 flex flex-col gap-1">
                {recordings.map((r) => (
                  <RecordingRow
                    key={r.folder}
                    rec={r}
                    disabled={busy}
                    onOpen={() => void openRecording(r.folder)}
                    onDelete={(e) => requestRecordingDelete(e, r)}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
      {pendingDelete && (
        <ConfirmDialog
          title={`Delete “${pendingDelete.item.name}”?`}
          description={
            pendingDelete.kind === 'project'
              ? 'This permanently deletes the project and its managed media copies. Original files imported from elsewhere are not affected.'
              : 'This permanently deletes the saved recording and cannot be undone.'
          }
          busy={busy}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </>
  )
}

function ActionCard({
  icon,
  label,
  hint,
  accent,
  disabled,
  onClick
}: {
  icon: React.ReactNode
  label: string
  hint: string
  accent?: boolean
  disabled?: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'group flex cursor-pointer flex-col items-start gap-3 rounded-xl border p-3.5 text-left transition-[background-color,border-color,transform] duration-150 active:not-disabled:scale-[0.99] disabled:cursor-default disabled:opacity-50',
        accent
          ? 'border-fg/15 bg-panel-2 enabled:hover:border-fg/25 enabled:hover:bg-panel-hover'
          : 'border-border bg-panel enabled:hover:border-border enabled:hover:bg-panel-2'
      )}
    >
      <span className={cn('[&>svg]:block', accent ? 'text-fg' : 'text-fg-dim group-hover:text-fg')}>
        {icon}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-[13px] font-semibold text-fg">{label}</span>
        <span className="text-[11px] text-fg-dim">{hint}</span>
      </span>
    </button>
  )
}

function ViewToggle({
  active,
  label,
  onClick,
  children
}: {
  active: boolean
  label: string
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      title={label}
      className={cn(
        'flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-[7px] transition-colors duration-100 [&>svg]:block',
        active ? 'bg-panel-2 text-fg' : 'text-fg-dim hover:text-fg'
      )}
    >
      {children}
    </button>
  )
}

function ProjectCard({
  project,
  disabled,
  onOpen,
  onDelete
}: {
  project: ProjectInfo
  disabled: boolean
  onOpen: () => void
  onDelete: (e: React.MouseEvent) => void
}): React.JSX.Element {
  return (
    <button
      className="group relative flex cursor-pointer flex-col text-left text-fg transition-opacity duration-150 disabled:cursor-default disabled:opacity-60"
      onClick={onOpen}
      disabled={disabled}
      title={project.name}
    >
      <div className="relative aspect-[16/10] overflow-hidden bg-black transition-opacity duration-150 group-enabled:group-hover:opacity-90">
        {project.previewSource && (
          <PosterThumb
            id={project.previewAssetId ?? undefined}
            kind={project.previewKind ?? 'video'}
            source={project.previewSource}
            projectFolder={project.folder}
            videoUrl={project.previewUrl}
            posterUrl={project.posterUrl}
            alt={project.name}
            className="pointer-events-none h-full w-full"
          />
        )}
        <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-[7px] bg-black/[0.68] px-[7px] py-[3px] text-[11px] text-white tabular-nums [&>svg]:block">
          <ClockIcon /> {formatDuration(project.durationSec)}
        </span>
        <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-[7px] bg-black/[0.68] px-[7px] py-[3px] text-[11px] text-white tabular-nums">
          {project.clipCount} clip{project.clipCount === 1 ? '' : 's'}
        </span>
        <span
          className="absolute top-2 right-2 inline-flex h-7 w-7 items-center justify-center rounded-lg bg-black/60 text-white opacity-0 transition-[opacity,background-color] duration-150 group-hover:opacity-100 hover:bg-danger [&>svg]:block"
          role="button"
          aria-label="Delete project"
          onClick={onDelete}
        >
          <TrashIcon />
        </span>
      </div>
      <div className="flex min-w-0 flex-col gap-[3px] pt-2.5">
        <span className="truncate text-[13px] font-semibold">{project.name}</span>
        <span className="text-xs text-fg-dim">{formatDate(project.createdAt)}</span>
      </div>
    </button>
  )
}

function ProjectRow({
  project,
  disabled,
  onOpen,
  onDelete
}: {
  project: ProjectInfo
  disabled: boolean
  onOpen: () => void
  onDelete: (e: React.MouseEvent) => void
}): React.JSX.Element {
  return (
    <button
      className="group relative flex cursor-pointer items-center gap-3 rounded-[10px] px-2.5 py-2 text-left text-fg transition-colors duration-150 enabled:hover:bg-white/[0.03] active:not-disabled:scale-[0.997] disabled:cursor-default disabled:opacity-60"
      onClick={onOpen}
      disabled={disabled}
      title={project.name}
    >
      <div className="relative h-11 w-[70px] shrink-0 overflow-hidden rounded-md bg-black">
        {project.previewSource && (
          <PosterThumb
            id={project.previewAssetId ?? undefined}
            kind={project.previewKind ?? 'video'}
            source={project.previewSource}
            projectFolder={project.folder}
            videoUrl={project.previewUrl}
            posterUrl={project.posterUrl}
            alt={project.name}
            className="pointer-events-none h-full w-full"
          />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-semibold">{project.name}</div>
        <div className="text-xs text-fg-dim">
          {formatDate(project.createdAt)} · {project.clipCount} clip{project.clipCount === 1 ? '' : 's'}
        </div>
      </div>
      <span className="inline-flex items-center gap-1 text-xs text-fg-dim tabular-nums [&>svg]:block group-hover:opacity-0">
        <ClockIcon /> {formatDuration(project.durationSec)}
      </span>
      <span
        className="absolute right-2.5 inline-flex h-7 w-7 items-center justify-center rounded-lg text-fg-dim opacity-0 transition-[opacity,color,background-color] duration-150 group-hover:opacity-100 hover:bg-danger hover:text-white [&>svg]:block"
        role="button"
        aria-label="Delete project"
        onClick={onDelete}
      >
        <TrashIcon />
      </span>
    </button>
  )
}

function RecordingRow({
  rec,
  disabled,
  onOpen,
  onDelete
}: {
  rec: RecordingInfo
  disabled: boolean
  onOpen: () => void
  onDelete: (e: React.MouseEvent) => void
}): React.JSX.Element {
  return (
    <button
      className="group relative flex cursor-pointer items-center gap-3 rounded-[10px] px-2.5 py-2 text-left text-fg transition-colors duration-150 enabled:hover:bg-white/[0.03] active:not-disabled:scale-[0.997] disabled:cursor-default disabled:opacity-60"
      onClick={onOpen}
      disabled={disabled}
      title={`${rec.name} — opens as a new project`}
    >
      <div className="relative h-11 w-[70px] shrink-0 overflow-hidden rounded-md bg-black">
        <PosterThumb
          kind="recording"
          source={rec.folder}
          videoUrl={rec.videoUrl}
          posterUrl={rec.posterUrl}
          alt={rec.name}
          className="pointer-events-none h-full w-full"
        />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-semibold">{rec.name}</div>
        <div className="text-xs text-fg-dim">{formatDate(rec.createdAt)}</div>
      </div>
      <span className="inline-flex items-center gap-1 text-xs text-fg-dim tabular-nums [&>svg]:block group-hover:opacity-0">
        <ClockIcon /> {formatDuration(rec.durationSec)}
      </span>
      <span
        className="absolute right-2.5 inline-flex h-7 w-7 items-center justify-center rounded-lg text-fg-dim opacity-0 transition-[opacity,color,background-color] duration-150 group-hover:opacity-100 hover:bg-danger hover:text-white [&>svg]:block"
        role="button"
        aria-label="Delete recording"
        onClick={onDelete}
      >
        <TrashIcon />
      </span>
    </button>
  )
}
