/** Sort dropdown for list pages; mirrors the clickable table headers (which are hidden on mobile). */
export function SortSelect<K extends string>({ cols, sort, onChange }: { cols: { key: K; label: string }[]; sort: { key: K; asc: boolean }; onChange: (s: { key: K; asc: boolean }) => void }) {
  return (
    <select
      className="input"
      aria-label="Sort by"
      value={`${sort.key}:${sort.asc ? 'asc' : 'desc'}`}
      onChange={(e) => {
        const [key, dir] = e.target.value.split(':')
        onChange({ key: key as K, asc: dir === 'asc' })
      }}
    >
      {cols.flatMap((c) => [
        <option key={c.key + ':asc'} value={c.key + ':asc'}>{c.label} ▲</option>,
        <option key={c.key + ':desc'} value={c.key + ':desc'}>{c.label} ▼</option>,
      ])}
    </select>
  )
}
