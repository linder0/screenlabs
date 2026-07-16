import { createContext, useContext, useState } from 'react'
import { cn } from './cn'

const MenuContext = createContext<{ close: () => void } | null>(null)

interface MenuProps {
  /** Renders the trigger; call `toggle` to open/close. */
  trigger: (state: { open: boolean; toggle: () => void }) => React.ReactNode
  children: React.ReactNode
  align?: 'left' | 'right'
  className?: string
}

/** A lightweight popover menu: trigger + click-away backdrop + item list. */
export function Menu({ trigger, children, align = 'left', className }: MenuProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const close = (): void => setOpen(false)

  return (
    <div className="relative">
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={close} />
          <div
            className={cn(
              'absolute top-[calc(100%+6px)] z-[21] flex min-w-[150px] flex-col gap-0.5 rounded-[10px] border border-border bg-panel-2 p-1 shadow-menu',
              align === 'right' ? 'right-0' : 'left-0',
              className
            )}
          >
            <MenuContext.Provider value={{ close }}>{children}</MenuContext.Provider>
          </div>
        </>
      )}
    </div>
  )
}

interface MenuItemProps {
  active?: boolean
  onSelect?: () => void
  children: React.ReactNode
}

export function MenuItem({ active, onSelect, children }: MenuItemProps): React.JSX.Element {
  const ctx = useContext(MenuContext)
  return (
    <button
      type="button"
      className={cn(
        'cursor-pointer rounded-md px-2.5 py-[7px] text-left text-[13px] text-fg hover:bg-white/[0.06]',
        active && 'bg-accent/[0.14] text-accent'
      )}
      onClick={() => {
        onSelect?.()
        ctx?.close()
      }}
    >
      {children}
    </button>
  )
}
