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
    <div className="w-list">
      {items.length === 0 && <div className="w-list-empty">{emptyText}</div>}
      {items.map((item) => (
        <button key={item.key} className="w-list-item" onClick={item.onClick}>
          {item.icon}
          <span className="w-list-title">{item.title}</span>
          {item.sub && <span className="w-list-sub">{item.sub}</span>}
        </button>
      ))}
    </div>
  )
}
