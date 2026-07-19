import { useEffect, useRef, useState } from 'react'
import type { AssetKind, LoadedAsset, MediaFolder } from '@shared/types'
import PosterThumb from '@/components/PosterThumb'
import { ChevronDownIcon, FolderIcon, GridIcon, ListIcon, PlusIcon, TrashIcon } from '@/components/icons'
import { formatTime } from '@/util/format'
import { pathsFromFileList } from '@/util/files'
import { cn, ConfirmDialog } from '@/ui'
import { TEXT_PRESETS, type TextPreset } from './editor/textPresets'
import { ASSET_DRAG_TYPE } from './timeline/ClipsLane'

type ViewMode = 'list' | 'grid'
type DropEdge = 'before' | 'after'
interface MediaGroup {
  key: string
  label: string
  folderId?: string
  kind?: AssetKind
  custom: boolean
  /** Nesting depth (root folders and kind groups are 0). */
  depth: number
  items: LoadedAsset[]
}
type PendingDelete =
  | { kind: 'assets'; ids: string[]; names: string[] }
  | { kind: 'folder'; folder: MediaFolder; ids: string[]; folderIds: string[] }

const MEDIA_REORDER_DRAG_TYPE = 'application/x-ssd-media-reorder'
const FOLDER_DRAG_TYPE = 'application/x-ssd-folder-reorder'
/** Horizontal indent per nesting level, in pixels. */
const FOLDER_INDENT = 12

/** Automatic explorer groups, in display order. */
const GROUPS: { kind: AssetKind; label: string }[] = [
  { kind: 'recording', label: 'Recordings' },
  { kind: 'video', label: 'Videos' },
  { kind: 'image', label: 'Images' },
  { kind: 'audio', label: 'Voiceovers' }
]

function beginAssetDrag(event: React.DragEvent<HTMLElement>, assetId: string): void {
  event.dataTransfer.setData(ASSET_DRAG_TYPE, assetId)
  event.dataTransfer.setData(MEDIA_REORDER_DRAG_TYPE, assetId)
  event.dataTransfer.effectAllowed = 'copyMove'

  const frame = event.currentTarget.matches('[data-asset-thumb]')
    ? event.currentTarget
    : event.currentTarget.querySelector<HTMLElement>('[data-asset-thumb]')
  if (!frame) return

  const rect = frame.getBoundingClientRect()
  const width = Math.max(1, Math.round(rect.width))
  const height = Math.max(1, Math.round(rect.height))
  const scale = window.devicePixelRatio || 1
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  canvas.style.cssText = `position:fixed;left:-9999px;top:-9999px;width:${width}px;height:${height}px`

  const context = canvas.getContext('2d')
  if (!context) return
  context.scale(scale, scale)
  context.beginPath()
  context.roundRect(0, 0, width, height, Math.min(7, height / 4))
  context.clip()
  context.fillStyle = '#1c1c19'
  context.fillRect(0, 0, width, height)

  const image = frame.querySelector('img')
  if (image?.complete && image.naturalWidth > 0) {
    const imageScale = Math.max(width / image.naturalWidth, height / image.naturalHeight)
    const drawWidth = image.naturalWidth * imageScale
    const drawHeight = image.naturalHeight * imageScale
    context.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight)
  }

  context.strokeStyle = 'rgba(255, 255, 255, 0.18)'
  context.lineWidth = 1
  context.strokeRect(0.5, 0.5, width - 1, height - 1)

  document.body.appendChild(canvas)
  event.dataTransfer.setDragImage(canvas, Math.min(20, width / 2), height / 2)
  requestAnimationFrame(() => canvas.remove())
}

/**
 * The project's media bin, CapCut-style. Every asset (recordings, pasted/dropped media) is one
 * drag away from the timeline — or one click on + to append.
 */
export default function MediaPanel({
  assets,
  onAdd,
  onAddTextPreset,
  onImportPaths,
  onRename,
  onFocusAsset,
  folders,
  onAssetsChange,
  onFoldersChange,
  onDeleteAssets
}: {
  assets: LoadedAsset[]
  onAdd: (assetId: string) => void
  /** Insert a text element styled by a preset (Title, Lower third, ...). */
  onAddTextPreset: (preset: TextPreset) => void
  onImportPaths: (paths: string[]) => void
  onRename: (assetId: string, name: string) => void
  onFocusAsset: (assetId: string | null) => void
  folders: MediaFolder[]
  onAssetsChange: (assets: LoadedAsset[]) => void
  onFoldersChange: (folders: MediaFolder[]) => void
  onDeleteAssets: (assetIds: string[]) => Promise<string[]>
}): React.JSX.Element {
  const fileRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<ViewMode>('list')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ assetId: string; edge: DropEdge } | null>(null)
  const [dropGroupKey, setDropGroupKey] = useState<string | null>(null)
  const [draggingFolderId, setDraggingFolderId] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null)
  const [deleting, setDeleting] = useState(false)
  const selectionAnchorRef = useRef<string | null>(null)

  // Children indexed by parent, preserving the display order of `folders`. A
  // folder whose parent is missing is treated as a root-level folder.
  const folderIds = new Set(folders.map((folder) => folder.id))
  const childrenByParent = new Map<string, MediaFolder[]>()
  const rootFolders: MediaFolder[] = []
  for (const folder of folders) {
    const parentId = folder.parentId && folderIds.has(folder.parentId) ? folder.parentId : undefined
    if (!parentId) {
      rootFolders.push(folder)
      continue
    }
    const siblings = childrenByParent.get(parentId) ?? []
    siblings.push(folder)
    childrenByParent.set(parentId, siblings)
  }

  // Flatten the folder tree into an ordered render list, skipping subtrees whose
  // ancestor is collapsed. Kind groups for unfiled assets follow at the root.
  const folderGroups: MediaGroup[] = []
  const walkFolders = (siblings: MediaFolder[], depth: number): void => {
    for (const folder of siblings) {
      folderGroups.push({
        key: `folder:${folder.id}`,
        label: folder.name,
        folderId: folder.id,
        custom: true,
        depth,
        items: assets.filter((asset) => asset.folderId === folder.id)
      })
      if (!collapsed.has(`folder:${folder.id}`)) {
        walkFolders(childrenByParent.get(folder.id) ?? [], depth + 1)
      }
    }
  }
  walkFolders(rootFolders, 0)

  const kindGroups: MediaGroup[] = GROUPS.map(({ kind, label }) => ({
    key: `kind:${kind}`,
    label,
    kind,
    custom: false,
    depth: 0,
    items: assets.filter((asset) => !asset.folderId && asset.kind === kind)
  })).filter((group) => group.items.length > 0)

  const groups: MediaGroup[] = [...folderGroups, ...kindGroups]
  const visibleAssetIds = groups.flatMap((group) =>
    collapsed.has(group.key) ? [] : group.items.map((asset) => asset.id)
  )
  const toggleGroup = (key: string): void =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const createFolder = (parentId?: string): void => {
    const id = `folder-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    onFoldersChange([...folders, { id, name: 'New Folder', parentId }])
    if (parentId) {
      setCollapsed((prev) => {
        const next = new Set(prev)
        next.delete(`folder:${parentId}`)
        return next
      })
    }
    setEditingFolderId(id)
  }

  const renameFolder = (folderId: string, name: string): void => {
    const trimmed = name.trim()
    if (trimmed) onFoldersChange(folders.map((folder) => (folder.id === folderId ? { ...folder, name: trimmed } : folder)))
    setEditingFolderId(null)
  }

  /** Every folder id in the subtree rooted at `rootId` (inclusive). */
  const folderSubtree = (rootId: string): string[] => {
    const result: string[] = [rootId]
    for (let index = 0; index < result.length; index++) {
      for (const child of childrenByParent.get(result[index]) ?? []) result.push(child.id)
    }
    return result
  }

  /** True when `candidateParentId` sits inside the subtree of `folderId`, which
   * would create a cycle if we reparented `folderId` under it. */
  const wouldCycle = (folderId: string, candidateParentId: string | undefined): boolean => {
    if (!candidateParentId) return false
    if (folderId === candidateParentId) return true
    const subtree = new Set(folderSubtree(folderId))
    return subtree.has(candidateParentId)
  }

  const moveFolder = (folderId: string, newParentId: string | undefined): void => {
    const folder = folders.find((item) => item.id === folderId)
    if (!folder || folder.parentId === newParentId || wouldCycle(folderId, newParentId)) return
    onFoldersChange(
      folders.map((item) => (item.id === folderId ? { ...item, parentId: newParentId } : item))
    )
    if (newParentId) {
      setCollapsed((prev) => {
        const next = new Set(prev)
        next.delete(`folder:${newParentId}`)
        return next
      })
    }
  }

  const requestFolderDelete = (folderId: string): void => {
    const folder = folders.find((item) => item.id === folderId)
    if (!folder) return
    const subtree = new Set(folderSubtree(folderId))
    setPendingDelete({
      kind: 'folder',
      folder,
      folderIds: [...subtree],
      ids: assets.filter((asset) => asset.folderId && subtree.has(asset.folderId)).map((asset) => asset.id)
    })
  }

  const requestAssetDelete = (assetId: string): void => {
    const ids = selectedIds.has(assetId) ? [...selectedIds] : [assetId]
    setPendingDelete({
      kind: 'assets',
      ids,
      names: ids.map((id) => assets.find((asset) => asset.id === id)?.name).filter((name): name is string => Boolean(name))
    })
  }

  const confirmDelete = async (): Promise<void> => {
    if (!pendingDelete || deleting) return
    setDeleting(true)
    try {
      const deletedIds = pendingDelete.ids.length > 0 ? await onDeleteAssets(pendingDelete.ids) : []
      const deleted = new Set(deletedIds)
      setSelectedIds((previous) => new Set([...previous].filter((id) => !deleted.has(id))))
      onFocusAsset(null)

      if (pendingDelete.kind === 'folder' && deletedIds.length === pendingDelete.ids.length) {
        const removed = new Set(pendingDelete.folderIds)
        onFoldersChange(folders.filter((folder) => !removed.has(folder.id)))
        setCollapsed((previous) => {
          const next = new Set(previous)
          for (const id of removed) next.delete(`folder:${id}`)
          return next
        })
      }
      if (deletedIds.length !== pendingDelete.ids.length) {
        alert('Some media files could not be deleted. They remain in the project.')
      }
      setPendingDelete(null)
    } finally {
      setDeleting(false)
    }
  }

  const moveAsset = (
    assetId: string,
    destinationFolderId: string | undefined,
    beforeAssetId: string | null
  ): void => {
    const source = assets.find((asset) => asset.id === assetId)
    if (!source || beforeAssetId === assetId) return
    const moved = { ...source, folderId: destinationFolderId }
    const next = assets.filter((asset) => asset.id !== assetId)
    let insertionIndex = beforeAssetId ? next.findIndex((asset) => asset.id === beforeAssetId) : -1
    if (insertionIndex < 0) {
      const belongsToDestination = (asset: LoadedAsset): boolean =>
        destinationFolderId
          ? asset.folderId === destinationFolderId
          : !asset.folderId && asset.kind === source.kind
      const lastIndex = next.findLastIndex(belongsToDestination)
      insertionIndex = lastIndex >= 0 ? lastIndex + 1 : next.length
    }
    next.splice(insertionIndex, 0, moved)
    onAssetsChange(next)
  }

  const finishDrop = (): void => {
    setDropTarget(null)
    setDropGroupKey(null)
    setDraggingFolderId(null)
  }

  useEffect(() => {
    const assetIds = new Set(assets.map((asset) => asset.id))
    setSelectedIds((previous) => {
      if ([...previous].every((id) => assetIds.has(id))) return previous
      return new Set([...previous].filter((id) => assetIds.has(id)))
    })
    if (selectionAnchorRef.current && !assetIds.has(selectionAnchorRef.current)) {
      selectionAnchorRef.current = null
    }
  }, [assets])

  const selectAsset = (
    assetId: string,
    event: React.MouseEvent<HTMLDivElement>
  ): void => {
    listRef.current?.focus({ preventScroll: true })
    const additive = event.metaKey || event.ctrlKey
    const anchorId = selectionAnchorRef.current

    if (event.shiftKey && anchorId) {
      const anchorIndex = visibleAssetIds.indexOf(anchorId)
      const targetIndex = visibleAssetIds.indexOf(assetId)
      if (anchorIndex >= 0 && targetIndex >= 0) {
        const start = Math.min(anchorIndex, targetIndex)
        const end = Math.max(anchorIndex, targetIndex)
        const range = visibleAssetIds.slice(start, end + 1)
        setSelectedIds((previous) => {
          const next = additive ? new Set(previous) : new Set<string>()
          for (const id of range) next.add(id)
          return next
        })
        onFocusAsset(assetId)
        return
      }
    }

    selectionAnchorRef.current = assetId
    if (additive) {
      const next = new Set(selectedIds)
      if (next.has(assetId)) next.delete(assetId)
      else next.add(assetId)
      setSelectedIds(next)
      onFocusAsset(next.has(assetId) ? assetId : [...next][0] ?? null)
      return
    }
    setSelectedIds(new Set([assetId]))
    onFocusAsset(assetId)
  }

  const clearSelection = (): void => {
    selectionAnchorRef.current = null
    setSelectedIds(new Set())
    onFocusAsset(null)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col px-editor-edge py-editor-edge">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[10px] tracking-[0.04em] text-fg-dim uppercase transition-colors hover:bg-white/[0.06] hover:text-fg [&>svg]:block"
            onClick={() => fileRef.current?.click()}
            title="Import media files"
          >
            <PlusIcon size={10} /> Import
          </button>
          <button
            type="button"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-fg-dim transition-colors hover:bg-panel-hover hover:text-fg"
            onClick={() => createFolder()}
            title="New media folder"
            aria-label="New media folder"
          >
            <FolderIcon size={14} />
          </button>
        </div>
        <div className="flex items-center gap-0.5">
          <ViewToggle mode="list" active={view === 'list'} onClick={() => setView('list')} />
          <ViewToggle mode="grid" active={view === 'grid'} onClick={() => setView('grid')} />
        </div>
      </div>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept="video/*,image/*"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          const paths = pathsFromFileList(files)
          if (paths.length) onImportPaths(paths)
          e.target.value = ''
        }}
      />

      <div
        ref={listRef}
        className="min-h-0 flex-1 overflow-y-auto outline-none"
        role="listbox"
        aria-label="Project media"
        aria-multiselectable="true"
        tabIndex={0}
        onDragEnd={finishDrop}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(FOLDER_DRAG_TYPE)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
        }}
        onDrop={(event) => {
          const folderDragId = event.dataTransfer.getData(FOLDER_DRAG_TYPE)
          if (!folderDragId) return
          event.preventDefault()
          moveFolder(folderDragId, undefined)
          finishDrop()
        }}
        onClick={(event) => {
          const target = event.target as HTMLElement
          if (!target.closest('[data-media-asset], [data-media-control]')) clearSelection()
        }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
            event.preventDefault()
            setSelectedIds(new Set(visibleAssetIds))
            onFocusAsset(visibleAssetIds[0] ?? null)
          } else if (event.key === 'Escape') {
            clearSelection()
          } else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedIds.size > 0) {
            event.preventDefault()
            event.stopPropagation()
            requestAssetDelete([...selectedIds][0])
          }
        }}
      >
        <TextPresetsGroup
          open={!collapsed.has('text-presets')}
          onToggle={() => toggleGroup('text-presets')}
          onInsert={onAddTextPreset}
        />
        {assets.length === 0 && folders.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-4 text-center text-[11px] leading-[1.6] text-fg-dim">
            Paste, drop, or import any video or image — it lands here instantly.
          </div>
        ) : (
          <div className="flex flex-col">
            {groups.map((group) => {
              const isOpen = !collapsed.has(group.key)
              return (
                <div key={group.key} style={{ paddingLeft: group.depth * FOLDER_INDENT }}>
                  <GroupHeader
                    label={group.label}
                    count={group.items.length}
                    open={isOpen}
                    custom={group.custom}
                    editing={group.custom && editingFolderId === group.folderId}
                    dropActive={dropGroupKey === group.key}
                    draggable={group.custom && editingFolderId !== group.folderId}
                    onToggle={() => toggleGroup(group.key)}
                    onEdit={() => group.folderId && setEditingFolderId(group.folderId)}
                    onRename={(name) => group.folderId && renameFolder(group.folderId, name)}
                    onDelete={() => group.folderId && requestFolderDelete(group.folderId)}
                    onCreateChild={() => group.folderId && createFolder(group.folderId)}
                    onDragStart={(event) => {
                      if (!group.custom || !group.folderId) return
                      event.dataTransfer.setData(FOLDER_DRAG_TYPE, group.folderId)
                      event.dataTransfer.effectAllowed = 'move'
                      setDraggingFolderId(group.folderId)
                    }}
                    onDragOver={(event) => {
                      const types = event.dataTransfer.types
                      if (types.includes(FOLDER_DRAG_TYPE)) {
                        if (!group.custom || (draggingFolderId && wouldCycle(draggingFolderId, group.folderId))) return
                        event.preventDefault()
                        event.dataTransfer.dropEffect = 'move'
                        setDropTarget(null)
                        setDropGroupKey(group.key)
                        return
                      }
                      if (!types.includes(MEDIA_REORDER_DRAG_TYPE)) return
                      event.preventDefault()
                      event.dataTransfer.dropEffect = 'move'
                      setDropTarget(null)
                      setDropGroupKey(group.key)
                    }}
                    onDragLeave={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropGroupKey(null)
                    }}
                    onDrop={(event) => {
                      const folderDragId = event.dataTransfer.getData(FOLDER_DRAG_TYPE)
                      if (folderDragId) {
                        event.preventDefault()
                        event.stopPropagation()
                        if (group.custom && group.folderId) moveFolder(folderDragId, group.folderId)
                        finishDrop()
                        return
                      }
                      const assetId = event.dataTransfer.getData(MEDIA_REORDER_DRAG_TYPE)
                      if (!assetId) return
                      event.preventDefault()
                      event.stopPropagation()
                      const source = assets.find((asset) => asset.id === assetId)
                      if (source && (group.custom || group.kind === source.kind)) {
                        moveAsset(assetId, group.folderId, null)
                      }
                      finishDrop()
                    }}
                  />
                  {isOpen &&
                    (view === 'grid' ? (
                      <div className="grid grid-cols-2 gap-2 pt-1 pb-2 pl-2">
                        {group.items.map((asset, index) => (
                          <AssetTile
                            key={asset.id}
                            asset={asset}
                            selected={selectedIds.has(asset.id)}
                            dropEdge={dropTarget?.assetId === asset.id ? dropTarget.edge : null}
                            onSelect={(event) => selectAsset(asset.id, event)}
                            onAdd={() => onAdd(asset.id)}
                            onRename={(name) => onRename(asset.id, name)}
                            onDelete={() => requestAssetDelete(asset.id)}
                            onDragOver={(event) => {
                              if (!event.dataTransfer.types.includes(MEDIA_REORDER_DRAG_TYPE)) return
                              event.preventDefault()
                              event.dataTransfer.dropEffect = 'move'
                              const rect = event.currentTarget.getBoundingClientRect()
                              const edge = event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
                              setDropGroupKey(null)
                              setDropTarget((previous) =>
                                previous?.assetId === asset.id && previous.edge === edge
                                  ? previous
                                  : { assetId: asset.id, edge }
                              )
                            }}
                            onDrop={(event) => {
                              const draggedId = event.dataTransfer.getData(MEDIA_REORDER_DRAG_TYPE)
                              if (!draggedId) return
                              event.preventDefault()
                              const rect = event.currentTarget.getBoundingClientRect()
                              const edge = event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
                              const beforeId = edge === 'before' ? asset.id : group.items[index + 1]?.id ?? null
                              moveAsset(draggedId, group.folderId, beforeId)
                              finishDrop()
                            }}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="flex flex-col">
                        {group.items.map((asset, index) => (
                          <AssetRow
                            key={asset.id}
                            asset={asset}
                            selected={selectedIds.has(asset.id)}
                            dropEdge={dropTarget?.assetId === asset.id ? dropTarget.edge : null}
                            onSelect={(event) => selectAsset(asset.id, event)}
                            onAdd={() => onAdd(asset.id)}
                            onRename={(name) => onRename(asset.id, name)}
                            onDelete={() => requestAssetDelete(asset.id)}
                            onDragOver={(event) => {
                              if (!event.dataTransfer.types.includes(MEDIA_REORDER_DRAG_TYPE)) return
                              event.preventDefault()
                              event.dataTransfer.dropEffect = 'move'
                              const rect = event.currentTarget.getBoundingClientRect()
                              const edge = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                              setDropGroupKey(null)
                              setDropTarget((previous) =>
                                previous?.assetId === asset.id && previous.edge === edge
                                  ? previous
                                  : { assetId: asset.id, edge }
                              )
                            }}
                            onDrop={(event) => {
                              const draggedId = event.dataTransfer.getData(MEDIA_REORDER_DRAG_TYPE)
                              if (!draggedId) return
                              event.preventDefault()
                              const rect = event.currentTarget.getBoundingClientRect()
                              const edge = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
                              const beforeId = edge === 'before' ? asset.id : group.items[index + 1]?.id ?? null
                              moveAsset(draggedId, group.folderId, beforeId)
                              finishDrop()
                            }}
                          />
                        ))}
                      </div>
                    ))}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {pendingDelete && (
        <ConfirmDialog
          title={
            pendingDelete.kind === 'folder'
              ? `Delete “${pendingDelete.folder.name}”?`
              : pendingDelete.ids.length === 1
                ? `Delete “${pendingDelete.names[0] ?? 'this file'}”?`
                : `Delete ${pendingDelete.ids.length} files?`
          }
          description={
            pendingDelete.kind === 'folder' && pendingDelete.ids.length === 0 ? (
              <>This removes the empty folder from the project.</>
            ) : (
              <>
                This removes {pendingDelete.ids.length === 1 ? 'this file' : 'these files'} and every matching clip from
                the timeline. Managed project copies are permanently deleted; original imports are not affected.
              </>
            )
          }
          busy={deleting}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </div>
  )
}

/** A collapsible folder header, VS Code explorer style: a rotating chevron, a
 * tinted uppercase label, and a faint item count. */
function GroupHeader({
  label,
  count,
  open,
  custom,
  editing,
  dropActive,
  draggable,
  onToggle,
  onEdit,
  onRename,
  onDelete,
  onCreateChild,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop
}: {
  label: string
  count: number
  open: boolean
  custom: boolean
  editing: boolean
  dropActive: boolean
  draggable: boolean
  onToggle: () => void
  onEdit: () => void
  onRename: (name: string) => void
  onDelete: () => void
  onCreateChild: () => void
  onDragStart: (event: React.DragEvent<HTMLDivElement>) => void
  onDragOver: (event: React.DragEvent<HTMLDivElement>) => void
  onDragLeave: (event: React.DragEvent<HTMLDivElement>) => void
  onDrop: (event: React.DragEvent<HTMLDivElement>) => void
}): React.JSX.Element {
  const [name, setName] = useState(label)

  useEffect(() => {
    if (!editing) setName(label)
  }, [editing, label])

  const finishEditing = (commit: boolean): void => {
    onRename(commit ? name : label)
  }

  return (
    <div
      data-media-control
      className={cn(
        'group/folder flex w-full items-center gap-2 rounded-md px-1 py-1 text-left transition-colors hover:bg-panel-hover',
        dropActive && 'bg-accent/[0.14] ring-1 ring-inset ring-accent/50'
      )}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <button
        type="button"
        className={cn('flex-shrink-0 cursor-pointer text-fg-dim transition-transform', !open && '-rotate-90')}
        onClick={onToggle}
        aria-label={open ? `Collapse ${label}` : `Expand ${label}`}
        aria-expanded={open}
      >
        <ChevronDownIcon size={14} />
      </button>
      {editing ? (
        <input
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={() => finishEditing(true)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') finishEditing(true)
            else if (event.key === 'Escape') finishEditing(false)
          }}
          className="min-w-0 flex-1 rounded border border-accent bg-panel-2 px-1 py-px text-[11px] text-fg outline-none"
          aria-label="Folder name"
        />
      ) : (
        <button
          type="button"
          className="min-w-0 flex-1 cursor-pointer truncate text-left text-[11px] font-semibold tracking-[0.06em] text-fg-dim uppercase"
          onClick={onToggle}
          onDoubleClick={(event) => {
            if (!custom) return
            event.stopPropagation()
            onEdit()
          }}
          title={custom ? 'Double-click to rename' : undefined}
        >
          {label}
        </button>
      )}
      <span className="flex-shrink-0 text-[10px] text-fg-dim/60 tabular-nums">{count}</span>
      {custom && !editing && (
        <>
          <button
            type="button"
            className="hidden h-4 w-4 flex-shrink-0 cursor-pointer items-center justify-center rounded text-fg-dim group-hover/folder:flex hover:bg-white/10 hover:text-fg"
            onClick={(event) => {
              event.stopPropagation()
              onCreateChild()
            }}
            title={`New folder inside ${label}`}
            aria-label={`New folder inside ${label}`}
          >
            <PlusIcon size={11} />
          </button>
          <button
            type="button"
            className="hidden h-4 w-4 flex-shrink-0 cursor-pointer items-center justify-center rounded text-[14px] leading-none text-fg-dim group-hover/folder:flex hover:bg-white/10 hover:text-fg"
            onClick={onDelete}
            title={`Delete ${label}`}
            aria-label={`Delete ${label}`}
          >
            ×
          </button>
        </>
      )}
    </div>
  )
}

/** The list/grid view switcher, mirroring CapCut's toolbar toggle. */
function ViewToggle({
  mode,
  active,
  onClick
}: {
  mode: ViewMode
  active: boolean
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={cn(
        'flex h-6 w-6 cursor-pointer items-center justify-center rounded-md transition-colors',
        active ? 'bg-panel-2 text-fg' : 'text-fg-dim hover:bg-panel-hover hover:text-fg'
      )}
      onClick={onClick}
      aria-pressed={active}
      title={mode === 'list' ? 'List view' : 'Grid view'}
    >
      {mode === 'list' ? <ListIcon size={15} /> : <GridIcon size={15} />}
    </button>
  )
}

/** A single file row, file-explorer style: a thumbnail, name, a faint duration,
 * and an append action that appears on hover. Double-click the name to rename. */
function AssetRow({
  asset,
  selected,
  dropEdge,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  onDragOver,
  onDrop
}: {
  asset: LoadedAsset
  selected: boolean
  dropEdge: DropEdge | null
  onSelect: (event: React.MouseEvent<HTMLDivElement>) => void
  onAdd: () => void
  onRename: (name: string) => void
  onDelete: () => void
  onDragOver: (event: React.DragEvent<HTMLDivElement>) => void
  onDrop: (event: React.DragEvent<HTMLDivElement>) => void
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  return (
    <div
      data-media-asset
      role="option"
      aria-selected={selected}
      className={cn(
        'group relative flex items-center gap-2 rounded-md py-0.5 pr-1 pl-2 select-none transition-colors hover:bg-panel-hover',
        selected && 'bg-accent/[0.14]'
      )}
      onClick={onSelect}
      onDragOver={onDragOver}
      onDrop={onDrop}
      draggable={!editing}
      onDragStart={(event) => beginAssetDrag(event, asset.id)}
      title={editing ? undefined : `${asset.name} — drag onto the timeline or click + to append`}
    >
      <div
        data-asset-thumb
        className={cn(
          'relative aspect-video h-7 flex-shrink-0 overflow-hidden rounded border border-border bg-black',
          !editing && 'cursor-grab active:cursor-grabbing'
        )}
      >
        <PosterThumb
          id={asset.id}
          kind={asset.kind}
          source={asset.source}
          projectFolder={asset.projectFolder}
          videoUrl={asset.url}
          posterUrl={asset.posterUrl}
          alt={asset.name}
          className="pointer-events-none h-full w-full"
        />
      </div>
      <EditableName
        name={asset.name}
        onRename={onRename}
        onEditingChange={setEditing}
        className="min-w-0 flex-1 truncate text-[12px] text-fg-dim group-hover:text-fg"
      />
      {asset.durationSec > 0 && !editing && (
        <span className="flex-shrink-0 text-[10px] text-fg-dim/60 tabular-nums group-hover:hidden">
          {formatTime(asset.durationSec)}
        </span>
      )}
      {!editing && (
        <>
          <button
            type="button"
            data-media-control
            className="hidden h-5 w-5 flex-shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-dim transition-[background-color,color] group-hover:flex hover:bg-danger hover:text-white"
            onClick={(event) => {
              event.stopPropagation()
              onDelete()
            }}
            aria-label={`Delete ${asset.name}`}
            title={`Delete ${asset.name}`}
          >
            <TrashIcon size={12} />
          </button>
          <button
            type="button"
            data-media-control
            className="hidden h-5 w-5 flex-shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-dim transition-[background-color,color] group-hover:flex hover:bg-accent hover:text-bg"
            onClick={(event) => {
              event.stopPropagation()
              onAdd()
            }}
            aria-label={`Add ${asset.name} to timeline`}
          >
            <PlusIcon size={13} />
          </button>
        </>
      )}
      {dropEdge && (
        <span
          className={cn(
            'pointer-events-none absolute right-1 left-1 z-10 h-px bg-accent',
            dropEdge === 'before' ? 'top-0' : 'bottom-0'
          )}
        />
      )}
    </div>
  )
}

/** A thumbnail tile for grid view: a poster with a duration badge and a hover
 * append button. Double-click the name to rename. */
function AssetTile({
  asset,
  selected,
  dropEdge,
  onSelect,
  onAdd,
  onRename,
  onDelete,
  onDragOver,
  onDrop
}: {
  asset: LoadedAsset
  selected: boolean
  dropEdge: DropEdge | null
  onSelect: (event: React.MouseEvent<HTMLDivElement>) => void
  onAdd: () => void
  onRename: (name: string) => void
  onDelete: () => void
  onDragOver: (event: React.DragEvent<HTMLDivElement>) => void
  onDrop: (event: React.DragEvent<HTMLDivElement>) => void
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  return (
    <div
      data-media-asset
      role="option"
      aria-selected={selected}
      className={cn('group relative rounded-md select-none', selected && 'bg-accent/[0.14]')}
      onClick={onSelect}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div
        data-asset-thumb
        className={cn(
          'relative aspect-video overflow-hidden rounded-lg border border-border bg-black transition-colors group-hover:border-fg/25',
          selected && 'border-accent group-hover:border-accent',
          !editing && 'cursor-grab active:cursor-grabbing'
        )}
        draggable={!editing}
        onDragStart={(event) => beginAssetDrag(event, asset.id)}
        title={editing ? undefined : `${asset.name} — drag onto the timeline or click + to append`}
      >
        <PosterThumb
          id={asset.id}
          kind={asset.kind}
          source={asset.source}
          projectFolder={asset.projectFolder}
          videoUrl={asset.url}
          posterUrl={asset.posterUrl}
          alt={asset.name}
          className="pointer-events-none h-full w-full"
        />
        {asset.durationSec > 0 && (
          <span className="absolute right-1 bottom-1 rounded-[5px] bg-black/70 px-1 py-px text-[9px] text-white tabular-nums">
            {formatTime(asset.durationSec)}
          </span>
        )}
        <div className="absolute top-1 right-1 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            data-media-control
            className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-md bg-black/70 text-white hover:bg-danger"
            onClick={(event) => {
              event.stopPropagation()
              onDelete()
            }}
            aria-label={`Delete ${asset.name}`}
            title={`Delete ${asset.name}`}
          >
            <TrashIcon size={11} />
          </button>
          <button
            type="button"
            data-media-control
            className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-md bg-black/70 text-white hover:bg-accent"
            onClick={(event) => {
              event.stopPropagation()
              onAdd()
            }}
            aria-label={`Add ${asset.name} to timeline`}
          >
            <PlusIcon size={12} />
          </button>
        </div>
      </div>
      <EditableName
        name={asset.name}
        onRename={onRename}
        onEditingChange={setEditing}
        className="mt-1 block w-full truncate text-[11px] text-fg-dim group-hover:text-fg"
      />
      {dropEdge && (
        <span
          className={cn(
            'pointer-events-none absolute top-0 bottom-0 z-10 w-px bg-accent',
            dropEdge === 'before' ? 'left-0' : 'right-0'
          )}
        />
      )}
    </div>
  )
}

/** Inline-editable text: shows the name, and turns into a text field when
 * double-clicked so the asset can be renamed. Commits on Enter/blur, cancels on Esc. */
function EditableName({
  name,
  onRename,
  onEditingChange,
  className
}: {
  name: string
  onRename: (name: string) => void
  onEditingChange?: (editing: boolean) => void
  className?: string
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(name)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editing) setValue(name)
  }, [name, editing])

  useEffect(() => {
    if (editing) inputRef.current?.select()
  }, [editing])

  const start = (): void => {
    setValue(name)
    setEditing(true)
    onEditingChange?.(true)
  }
  const finish = (commit: boolean): void => {
    if (commit) {
      const next = value.trim()
      if (next && next !== name) onRename(next)
    }
    setEditing(false)
    onEditingChange?.(false)
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') finish(true)
          else if (e.key === 'Escape') finish(false)
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'min-w-0 flex-1 rounded border border-accent bg-panel-2 px-1 py-px text-[12px] text-fg outline-none',
          className
        )}
      />
    )
  }

  return (
    <span
      className={cn('cursor-text', className)}
      onDoubleClick={(event) => {
        event.stopPropagation()
        start()
      }}
      title="Double-click to rename"
    >
      {name}
    </span>
  )
}

/** Canva-style reusable text inserts: a collapsible group of preset styles
 * (Title, Lower third, ...) that drop a pre-configured text element at the
 * playhead. Presets are static data, not assets — nothing here is a file. */
function TextPresetsGroup({
  open,
  onToggle,
  onInsert
}: {
  open: boolean
  onToggle: () => void
  onInsert: (preset: TextPreset) => void
}): React.JSX.Element {
  return (
    <div>
      <div className="group/folder flex w-full items-center gap-2 rounded-md px-1 py-1 text-left transition-colors hover:bg-panel-hover">
        <button
          type="button"
          className={cn('flex-shrink-0 cursor-pointer text-fg-dim transition-transform', !open && '-rotate-90')}
          onClick={onToggle}
          aria-label={open ? 'Collapse Text' : 'Expand Text'}
          aria-expanded={open}
        >
          <ChevronDownIcon size={14} />
        </button>
        <button
          type="button"
          className="min-w-0 flex-1 cursor-pointer truncate text-left text-[10px] tracking-[0.06em] text-fg-dim uppercase"
          onClick={onToggle}
        >
          Text
        </button>
        <span className="flex-shrink-0 pr-1 text-[10px] text-fg-dim/50 tabular-nums">{TEXT_PRESETS.length}</span>
      </div>
      {open && (
        <div className="flex flex-col">
          {TEXT_PRESETS.map((preset) => (
            <div
              key={preset.id}
              className="group relative flex cursor-pointer items-center gap-2 rounded-md py-0.5 pr-1 pl-2 select-none transition-colors hover:bg-panel-hover"
              onClick={() => onInsert(preset)}
              title={`Insert a ${preset.name.toLowerCase()} text element at the playhead`}
            >
              <div className="flex aspect-video h-7 flex-shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-black">
                <span
                  className="leading-none"
                  style={{
                    color: preset.text.color,
                    fontWeight: preset.text.bold ? 700 : 400,
                    fontStyle: preset.text.italic ? 'italic' : 'normal',
                    fontSize: `${Math.max(8, Math.min(15, preset.text.fontSizeRel * 110))}px`,
                    background: preset.text.background,
                    padding: preset.text.background ? '1px 4px' : undefined,
                    borderRadius: preset.text.background ? 2 : undefined
                  }}
                >
                  Aa
                </span>
              </div>
              <span className="min-w-0 flex-1 truncate text-[12px] text-fg-dim group-hover:text-fg">
                {preset.name}
              </span>
              <span
                className="hidden h-5 w-5 flex-shrink-0 items-center justify-center rounded-md text-fg-dim group-hover:flex hover:bg-accent hover:text-bg"
                aria-hidden
              >
                <PlusIcon size={13} />
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
