import { app, clipboard } from 'electron'
import { existsSync } from 'fs'
import { copyFile, cp, mkdir, readdir, readFile, rename, rm, writeFile } from 'fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'path'
import type {
  AssetKind,
  AssetRef,
  DeleteAssetsResult,
  LoadedAsset,
  ProjectDoc,
  ProjectInfo,
  ProjectMeta,
  TrackDoc,
  Transcript
} from '@shared/types'
import { captureStagingDir, loadRecordingMeta, recordingsDir } from './recorder'

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm'])
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])

export function projectsDir(): string {
  return join(app.getPath('videos'), 'Screen Studio Dupe', 'Projects')
}

function legacyProjectsDir(): string {
  return join(app.getPath('userData'), 'projects')
}

function mediaUrl(path: string): string {
  return 'media://local' + encodeURI(path)
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function defaultProjectName(ms: number = Date.now()): string {
  const d = new Date(ms)
  const date = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `Project ${date}, ${time}`
}

function kindForExt(ext: string): AssetKind | null {
  if (VIDEO_EXT.has(ext)) return 'video'
  if (IMAGE_EXT.has(ext)) return 'image'
  return null
}

/** Strip runtime-only fields, leaving the portable persisted reference. */
function toRef(a: LoadedAsset): AssetRef {
  const { id, kind, name, folderId, source, storage, captureId, width, height, durationSec, hasAudio } = a
  return { id, kind, name, folderId, source, storage, captureId, width, height, durationSec, hasAudio }
}

function isInside(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path))
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

/** Resolve a managed relative path without allowing it to escape its package. */
function sourcePath(projectFolder: string, asset: AssetRef): string {
  if (asset.storage === 'external' || (asset.storage == null && isAbsolute(asset.source))) return asset.source
  const path = resolve(projectFolder, asset.source)
  if (!isInside(projectFolder, path)) throw new Error(`managed asset escapes project: ${asset.source}`)
  return path
}

function posterPathFor(
  projectFolder: string | undefined,
  asset: { id?: string; kind: AssetKind; source: string }
): string {
  if (projectFolder && asset.id) return join(projectFolder, 'generated', 'posters', `${asset.id}.jpg`)
  return asset.kind === 'recording' ? join(asset.source, 'poster.jpg') : `${asset.source}.poster.jpg`
}

function posterUrlIfExists(projectFolder: string, asset: AssetRef): string | undefined {
  const path = posterPathFor(projectFolder, asset)
  return existsSync(path) ? mediaUrl(path) : undefined
}

/** Persist a renderer-generated poster; returns its media:// URL. */
export async function savePoster(
  asset: { id?: string; kind: AssetKind; source: string; projectFolder?: string },
  data: ArrayBuffer
): Promise<string | null> {
  const path = posterPathFor(asset.projectFolder, asset)
  const parent = dirname(path)
  // Posters may only land inside our own storage roots.
  if (!isInside(recordingsDir(), parent) && !isInside(projectsDir(), parent)) return null
  try {
    await mkdir(parent, { recursive: true })
    await writeFile(path, Buffer.from(data))
    return mediaUrl(path)
  } catch (err) {
    console.error('poster save failed', err)
    return null
  }
}

/** Resolve a recording folder into a loadable asset (events + companion tracks). */
async function recordingAssetFromPath(
  projectFolder: string,
  folder: string,
  existing: AssetRef
): Promise<LoadedAsset> {
  const meta = await loadRecordingMeta(folder)
  let name: string | undefined = existing.name
  if (!name) {
    try {
      const stored = JSON.parse(await readFile(join(folder, 'meta.json'), 'utf8')) as { name?: string }
      name = stored.name
    } catch {
      // No stored name; fall through to a default below.
    }
  }
  const micPath = join(folder, 'mic.webm')
  const cameraPath = join(folder, 'camera.webm')
  return {
    ...existing,
    id: existing.id,
    kind: 'recording',
    name: name ?? basename(folder),
    width: meta.videoWidth,
    height: meta.videoHeight,
    durationSec: meta.durationSec,
    hasAudio: meta.hasAudio,
    projectFolder,
    url: meta.videoUrl,
    path: join(folder, 'screen.mp4'),
    events: meta.events,
    micUrl: existsSync(micPath) ? mediaUrl(micPath) : undefined,
    cameraUrl: existsSync(cameraPath) ? mediaUrl(cameraPath) : undefined,
    posterUrl: posterUrlIfExists(projectFolder, existing)
  }
}

/** Resolve an imported media file reference into a loadable asset. */
function assetFromMediaRef(projectFolder: string, ref: AssetRef, path = sourcePath(projectFolder, ref)): LoadedAsset {
  return {
    ...ref,
    projectFolder,
    url: mediaUrl(path),
    path,
    events: [],
    posterUrl: ref.kind === 'image' ? mediaUrl(path) : posterUrlIfExists(projectFolder, ref)
  }
}

async function resolveAsset(projectFolder: string, ref: AssetRef): Promise<LoadedAsset | null> {
  try {
    const path = sourcePath(projectFolder, ref)
    if (ref.kind === 'recording') {
      if (!existsSync(join(path, 'screen.mp4'))) return null
      return await recordingAssetFromPath(projectFolder, path, ref)
    }
    if (!existsSync(path)) return null
    return assetFromMediaRef(projectFolder, ref, path)
  } catch (err) {
    console.error('failed to resolve asset', ref.source, err)
    return null
  }
}

/** Move a newly captured recording into a project's managed media folder. */
export async function adoptRecordingAsset(projectFolder: string, recordingFolder: string): Promise<LoadedAsset> {
  if (!isInside(projectsDir(), projectFolder)) throw new Error('invalid project folder')
  const id = newId('asset')
  const rel = join('media', 'recordings', id)
  const dest = join(projectFolder, rel)
  await mkdir(dirname(dest), { recursive: true })
  if (isInside(recordingsDir(), recordingFolder) || isInside(captureStagingDir(), recordingFolder)) {
    try {
      await rename(recordingFolder, dest)
    } catch {
      await cp(recordingFolder, dest, { recursive: true })
      await rm(recordingFolder, { recursive: true, force: true })
    }
  } else {
    await cp(recordingFolder, dest, { recursive: true })
  }
  const ref: AssetRef = {
    id,
    kind: 'recording',
    name: '',
    source: rel,
    storage: 'managed',
    captureId: basename(recordingFolder),
    width: 0,
    height: 0,
    durationSec: 0,
    hasAudio: false
  }
  return recordingAssetFromPath(projectFolder, dest, ref)
}

async function writeDoc(folder: string, doc: ProjectDoc): Promise<void> {
  const path = join(folder, 'project.json')
  const temp = `${path}.tmp`
  await writeFile(temp, JSON.stringify(doc, null, 2))
  await rename(temp, path)
}

export function mainTrack(doc: ProjectDoc): TrackDoc {
  return doc.tracks!.find((t) => t.kind === 'main') ?? doc.tracks![0]
}

/** Ensure a document has a track list (migrates pre-multitrack projects). */
function normalizeTracks(doc: ProjectDoc): ProjectDoc {
  if (!doc.tracks || doc.tracks.length === 0) {
    doc.tracks = [
      { id: 'track-main', name: 'Main', kind: 'main', hidden: false, muted: false, locked: false, clips: doc.clips ?? [] }
    ]
  }
  doc.clips = mainTrack(doc).clips
  doc.version = 2
  doc.mediaFolders ??= []
  const folderIds = new Set(doc.mediaFolders.map((folder) => folder.id))
  // Sanitize nesting: drop parents that don't exist or would form a cycle so a
  // corrupt document can never make the media bin unreachable/infinite.
  for (const folder of doc.mediaFolders) {
    if (!folder.parentId) continue
    if (!folderIds.has(folder.parentId)) {
      delete folder.parentId
      continue
    }
    const seen = new Set<string>([folder.id])
    let ancestor = doc.mediaFolders.find((f) => f.id === folder.parentId)
    while (ancestor) {
      if (seen.has(ancestor.id)) {
        delete folder.parentId
        break
      }
      seen.add(ancestor.id)
      ancestor = ancestor.parentId ? doc.mediaFolders.find((f) => f.id === ancestor!.parentId) : undefined
    }
  }
  for (const asset of doc.assets) {
    asset.storage ??= isAbsolute(asset.source) ? 'external' : 'managed'
    if (asset.kind === 'recording') asset.captureId ??= basename(asset.source)
    if (asset.folderId && !folderIds.has(asset.folderId)) delete asset.folderId
  }
  return doc
}

async function readDoc(folder: string): Promise<ProjectDoc> {
  return normalizeTracks(JSON.parse(await readFile(join(folder, 'project.json'), 'utf8')) as ProjectDoc)
}

let storageReady: Promise<void> | null = null

/** Copy version-1 projects into portable packages; originals remain backups. */
async function ensureProjectStorage(): Promise<void> {
  if (storageReady) return storageReady
  storageReady = (async () => {
    await mkdir(projectsDir(), { recursive: true })
    let entries
    try {
      entries = await readdir(legacyProjectsDir(), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const legacyFolder = join(legacyProjectsDir(), entry.name)
      const destination = join(projectsDir(), `${entry.name}.ssdupe`)
      if (existsSync(destination)) continue
      const staging = `${destination}.migrating`
      await rm(staging, { recursive: true, force: true })
      try {
        const doc = await readDoc(legacyFolder)
        await mkdir(staging, { recursive: true })
        for (const asset of doc.assets) {
          const originalPath = sourcePath(legacyFolder, asset)
          if (!existsSync(originalPath)) continue
          if (asset.kind === 'recording') {
            const rel = join('media', 'recordings', asset.id)
            await mkdir(dirname(join(staging, rel)), { recursive: true })
            await cp(originalPath, join(staging, rel), { recursive: true })
            asset.source = rel
            asset.captureId = basename(originalPath)
          } else {
            const rel = join('media', 'imported', `${asset.id}-${basename(originalPath)}`)
            await mkdir(dirname(join(staging, rel)), { recursive: true })
            await copyFile(originalPath, join(staging, rel))
            asset.source = rel
          }
          asset.storage = 'managed'

          const oldPoster =
            asset.kind === 'recording' ? join(originalPath, 'poster.jpg') : `${originalPath}.poster.jpg`
          if (existsSync(oldPoster)) {
            const newPoster = posterPathFor(staging, asset)
            await mkdir(dirname(newPoster), { recursive: true })
            await copyFile(oldPoster, newPoster)
          }
        }
        const transcript = join(legacyFolder, 'transcript.json')
        if (existsSync(transcript)) {
          await mkdir(join(staging, 'metadata'), { recursive: true })
          await copyFile(transcript, join(staging, 'metadata', 'transcript.json'))
        }
        await writeDoc(staging, doc)
        await rename(staging, destination)
      } catch (err) {
        console.error('legacy project migration failed', legacyFolder, err)
        await rm(staging, { recursive: true, force: true })
      }
    }
  })()
  return storageReady
}

export async function createProject(options?: {
  name?: string
  recordingFolder?: string
}): Promise<ProjectMeta> {
  await ensureProjectStorage()
  const folder = join(projectsDir(), `project-${Date.now()}.ssdupe`)
  await mkdir(join(folder, 'media', 'imported'), { recursive: true })

  const doc: ProjectDoc = normalizeTracks({
    version: 2,
    name: options?.name ?? defaultProjectName(),
    createdAt: Date.now(),
    style: {},
    assets: [],
    clips: []
  })
  const assets: LoadedAsset[] = []

  if (options?.recordingFolder) {
    const asset = await adoptRecordingAsset(folder, options.recordingFolder)
    assets.push(asset)
    doc.assets.push(toRef(asset))
    mainTrack(doc).clips.push({
      id: newId('clip'),
      assetId: asset.id,
      inSec: 0,
      outSec: asset.durationSec,
      volume: 1,
      zooms: []
    })
    doc.clips = mainTrack(doc).clips
    if (!options.name) doc.name = asset.name
  }

  await writeDoc(folder, doc)
  return { folder, doc, assets }
}

export async function openProject(folder: string): Promise<ProjectMeta | null> {
  await ensureProjectStorage()
  if (!isInside(projectsDir(), folder)) return null
  let doc: ProjectDoc
  try {
    doc = await readDoc(folder)
  } catch (err) {
    console.error('failed to open project', folder, err)
    return null
  }
  const assets: LoadedAsset[] = []
  const missing = new Set<string>()
  for (const ref of doc.assets) {
    const asset = await resolveAsset(folder, ref)
    if (asset) assets.push(asset)
    else missing.add(ref.id)
  }
  // Drop clips whose media disappeared so the editor never dead-ends.
  if (missing.size > 0) {
    doc.assets = doc.assets.filter((a) => !missing.has(a.id))
    for (const track of doc.tracks!) {
      track.clips = track.clips.filter((c) => !(c.assetId != null && missing.has(c.assetId)))
    }
    doc.clips = mainTrack(doc).clips
  }
  return { folder, doc, assets }
}

export async function saveProject(folder: string, doc: ProjectDoc): Promise<void> {
  if (!isInside(projectsDir(), folder)) throw new Error('refusing to save outside projects dir')
  doc.version = 2
  await writeDoc(folder, doc)
}

/** Folder of an existing project that already wraps this recording, if any.
 * Newest wins, so re-opening a recording lands on your latest edits. */
export async function findProjectForRecording(recordingFolder: string): Promise<string | null> {
  await ensureProjectStorage()
  let entries
  try {
    entries = await readdir(projectsDir(), { withFileTypes: true })
  } catch {
    return null
  }
  const matches: { folder: string; createdAt: number }[] = []
  const captureId = basename(recordingFolder)
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.endsWith('.ssdupe')) continue
    const folder = join(projectsDir(), entry.name)
    try {
      const doc = await readDoc(folder)
      if (
        doc.assets.some(
          (a) =>
            a.kind === 'recording' &&
            (a.captureId === captureId || (a.storage === 'external' && a.source === recordingFolder))
        )
      ) {
        matches.push({ folder, createdAt: doc.createdAt })
      }
    } catch {
      // Unreadable project; skip it.
    }
  }
  if (matches.length === 0) return null
  matches.sort((a, b) => b.createdAt - a.createdAt)
  return matches[0].folder
}

/** Open the project that wraps a recording, creating one only if none exists.
 * This keeps a recording bound to a single, persistent project so edits
 * (zoom timestamps, trims, etc.) survive close/reopen instead of being
 * re-seeded into a throwaway duplicate every time the recording is opened. */
export async function openOrCreateForRecording(recordingFolder: string): Promise<ProjectMeta> {
  const existing = await findProjectForRecording(recordingFolder)
  if (existing) {
    const meta = await openProject(existing)
    if (meta) return meta
  }
  return createProject({ recordingFolder })
}

export async function listProjects(): Promise<ProjectInfo[]> {
  await ensureProjectStorage()
  let entries
  try {
    entries = await readdir(projectsDir(), { withFileTypes: true })
  } catch {
    return []
  }
  const infos: ProjectInfo[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.endsWith('.ssdupe')) continue
    const folder = join(projectsDir(), entry.name)
    let doc: ProjectDoc
    try {
      doc = await readDoc(folder)
    } catch {
      continue
    }
    const durationSec = doc.clips.reduce((sum, c) => sum + Math.max(0, c.outSec - c.inSec), 0)
    const firstAsset = doc.clips[0]
      ? doc.assets.find((a) => a.id === doc.clips[0].assetId)
      : doc.assets[0]
    const previewPath = firstAsset ? sourcePath(folder, firstAsset) : null
    const previewUrl = firstAsset
      ? mediaUrl(firstAsset.kind === 'recording' ? join(previewPath!, 'screen.mp4') : previewPath!)
      : null
    const posterUrl = firstAsset
      ? (firstAsset.kind === 'image' ? mediaUrl(previewPath!) : (posterUrlIfExists(folder, firstAsset) ?? null))
      : null
    infos.push({
      folder,
      name: doc.name,
      createdAt: doc.createdAt,
      durationSec,
      clipCount: doc.tracks!.reduce((sum, t) => sum + t.clips.length, 0),
      previewUrl,
      posterUrl,
      previewKind: firstAsset?.kind ?? null,
      previewSource: previewPath,
      previewAssetId: firstAsset?.id ?? null
    })
  }
  infos.sort((a, b) => b.createdAt - a.createdAt)
  return infos
}

export async function deleteProject(folder: string): Promise<boolean> {
  if (
    !isInside(projectsDir(), folder) ||
    resolve(folder) === resolve(projectsDir()) ||
    !basename(folder).endsWith('.ssdupe')
  ) {
    return false
  }
  await rm(folder, { recursive: true, force: true })
  return true
}

/**
 * Delete project-owned media from disk. Imported originals are never touched:
 * managed assets are project copies, while external assets are only unlinked
 * by the renderer after this call succeeds.
 */
export async function deleteProjectAssets(folder: string, assetIds: string[]): Promise<DeleteAssetsResult> {
  const result: DeleteAssetsResult = { deletedIds: [], failedIds: [] }
  if (
    !isInside(projectsDir(), folder) ||
    resolve(folder) === resolve(projectsDir()) ||
    !basename(folder).endsWith('.ssdupe')
  ) {
    result.failedIds = [...new Set(assetIds)]
    return result
  }

  let doc: ProjectDoc
  try {
    doc = await readDoc(folder)
  } catch {
    result.failedIds = [...new Set(assetIds)]
    return result
  }

  const requested = new Set(assetIds)
  const refs = new Map(doc.assets.map((asset) => [asset.id, asset]))
  const retainedPaths = new Set<string>()
  for (const asset of doc.assets) {
    const external = asset.storage === 'external' || (asset.storage == null && isAbsolute(asset.source))
    if (requested.has(asset.id) || external) continue
    try {
      retainedPaths.add(resolve(sourcePath(folder, asset)))
    } catch {
      // A malformed retained reference cannot authorize deleting anything.
    }
  }

  for (const id of requested) {
    const asset = refs.get(id)
    if (!asset) {
      result.failedIds.push(id)
      continue
    }
    if (asset.storage === 'external' || (asset.storage == null && isAbsolute(asset.source))) {
      result.deletedIds.push(id)
      continue
    }

    try {
      const path = sourcePath(folder, asset)
      // Managed media must live under the package's media directory. Never
      // permit a malformed project document to target project.json or parents.
      if (!isInside(join(folder, 'media'), path)) throw new Error('asset is outside project media')
      const poster = posterPathFor(folder, asset)
      if (!isInside(join(folder, 'generated', 'posters'), poster)) throw new Error('poster is outside generated data')
      if (!retainedPaths.has(resolve(path))) {
        await rm(path, { recursive: true, force: true })
      }
      await rm(poster, { force: true })
      result.deletedIds.push(id)
    } catch (err) {
      console.error('project asset delete failed', id, err)
      result.failedIds.push(id)
    }
  }
  return result
}

/** Copy media files into the project's package and return loadable assets.
 * Dimensions/duration are left at 0 — the renderer probes and persists them. */
export async function importMediaFiles(folder: string, paths: string[]): Promise<LoadedAsset[]> {
  if (!isInside(projectsDir(), folder)) throw new Error('invalid project folder')
  const assetsDir = join(folder, 'media', 'imported')
  await mkdir(assetsDir, { recursive: true })
  const out: LoadedAsset[] = []
  for (const src of paths) {
    const ext = extname(src).toLowerCase()
    const kind = kindForExt(ext)
    if (!kind || !existsSync(src)) continue
    const id = newId('asset')
    const dest = join(assetsDir, `${id}-${basename(src)}`)
    try {
      await copyFile(src, dest)
    } catch (err) {
      console.error('media import failed', src, err)
      continue
    }
    out.push(
      assetFromMediaRef(folder, {
        id,
        kind,
        name: basename(src, ext),
        source: relative(folder, dest),
        storage: 'managed',
        width: 0,
        height: 0,
        durationSec: 0,
        hasAudio: kind === 'video'
      })
    )
  }
  return out
}

/** Write a recorded audio blob (voiceover) into the project's managed media and
 * return its loadable asset. Duration is probed by the renderer afterwards. */
export async function saveAudioCapture(
  folder: string,
  data: ArrayBuffer,
  name?: string
): Promise<LoadedAsset> {
  if (!isInside(projectsDir(), folder)) throw new Error('invalid project folder')
  const assetsDir = join(folder, 'media', 'imported')
  await mkdir(assetsDir, { recursive: true })
  const id = newId('asset')
  const dest = join(assetsDir, `${id}-voiceover.webm`)
  await writeFile(dest, Buffer.from(data))
  return assetFromMediaRef(folder, {
    id,
    kind: 'audio',
    name: name?.trim() || 'Voiceover',
    source: relative(folder, dest),
    storage: 'managed',
    width: 0,
    height: 0,
    durationSec: 0,
    hasAudio: true
  })
}

/** Import whatever media is on the clipboard: raw image data or copied files. */
export async function importClipboardMedia(folder: string): Promise<LoadedAsset[]> {
  const image = clipboard.readImage()
  if (!image.isEmpty()) {
    if (!isInside(projectsDir(), folder)) throw new Error('invalid project folder')
    const assetsDir = join(folder, 'media', 'imported')
    await mkdir(assetsDir, { recursive: true })
    const id = newId('asset')
    const dest = join(assetsDir, `${id}-pasted.png`)
    await writeFile(dest, image.toPNG())
    const size = image.getSize()
    return [
      assetFromMediaRef(folder, {
        id,
        kind: 'image',
        name: 'Pasted image',
        source: relative(folder, dest),
        storage: 'managed',
        width: size.width,
        height: size.height,
        durationSec: 0,
        hasAudio: false
      })
    ]
  }
  // Files copied in Finder land on the clipboard as a file URL.
  const fileUrl = clipboard.read('public.file-url')
  if (fileUrl && fileUrl.startsWith('file://')) {
    const path = decodeURIComponent(new URL(fileUrl).pathname)
    return importMediaFiles(folder, [path])
  }
  return []
}

export async function saveTranscript(folder: string, transcript: Transcript): Promise<void> {
  if (!isInside(projectsDir(), folder)) throw new Error('refusing to write outside projects dir')
  await mkdir(join(folder, 'metadata'), { recursive: true })
  await writeFile(join(folder, 'metadata', 'transcript.json'), JSON.stringify(transcript, null, 2))
}

export async function loadTranscript(folder: string): Promise<Transcript | null> {
  try {
    return JSON.parse(await readFile(join(folder, 'metadata', 'transcript.json'), 'utf8')) as Transcript
  } catch {
    return null
  }
}
