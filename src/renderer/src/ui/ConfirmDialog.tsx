import { useEffect } from 'react'
import { Button } from './Button'
import { Modal } from './Modal'

export function ConfirmDialog({
  title,
  description,
  confirmLabel = 'Delete',
  busy = false,
  onConfirm,
  onCancel
}: {
  title: string
  description: React.ReactNode
  confirmLabel?: string
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}): React.JSX.Element {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || busy) return
      event.preventDefault()
      onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onCancel])

  return (
    <Modal onClose={busy ? undefined : onCancel} className="max-w-[420px]" role="alertdialog">
      <h3 className="text-[15px] font-semibold text-fg">{title}</h3>
      <div className="text-[12px] leading-relaxed text-fg-dim">{description}</div>
      <div className="mt-1 flex w-full gap-2">
        <Button fullWidth size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button fullWidth autoFocus size="sm" variant="danger" disabled={busy} onClick={onConfirm}>
          {busy ? 'Deleting…' : confirmLabel}
        </Button>
      </div>
    </Modal>
  )
}
