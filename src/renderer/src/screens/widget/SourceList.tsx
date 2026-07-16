export interface SourceItem {
  key: string | number
  icon: React.ReactNode
  title: string
  sub?: string
  onClick: () => void
}

export default function SourceList({
  items,
  emptyText
}: {
  items: SourceItem[]
  emptyText: string
}): React.JSX.Element {
  return (
    <div className="flex max-h-[220px] w-[700px] flex-col gap-0.5 overflow-y-auto rounded-[14px] border border-white/[0.08] bg-glass-strong p-1.5 shadow-glass backdrop-blur-[24px]">
      {items.length === 0 && <div className="p-5 text-center text-[12px] text-fg-dim">{emptyText}</div>}
      {items.map((item) => (
        <button
          key={item.key}
          className="flex cursor-pointer items-center gap-2.5 rounded-[9px] border-none bg-transparent px-3 py-[9px] text-left text-[13px] text-fg hover:bg-white/[0.07] [&>svg]:shrink-0 [&>svg]:text-fg-dim"
          onClick={item.onClick}
        >
          {item.icon}
          <span className="flex-1 truncate">{item.title}</span>
          {item.sub && <span className="shrink-0 text-[11px] text-fg-dim">{item.sub}</span>}
        </button>
      ))}
    </div>
  )
}
