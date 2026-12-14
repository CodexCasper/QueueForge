// Renders JSON as escaped text nodes inside spans. No dangerouslySetInnerHTML anywhere.
function node(v, ind, k) {
  const pad = '  '.repeat(ind)
  if (v === null || v === undefined) return <span key={k} className="j-null">null</span>
  if (typeof v === 'string') return <span key={k} className="j-str">{JSON.stringify(v)}</span>
  if (typeof v === 'number') return <span key={k} className="j-num">{String(v)}</span>
  if (typeof v === 'boolean') return <span key={k} className="j-bool">{String(v)}</span>
  if (Array.isArray(v)) {
    if (!v.length) return <span key={k}>[]</span>
    return (
      <span key={k}>
        {'[\n'}
        {v.map((x, i) => <span key={i}>{pad}{'  '}{node(x, ind + 1, 'v')}{i < v.length - 1 ? ',\n' : '\n'}</span>)}
        {pad}]
      </span>
    )
  }
  const keys = Object.keys(v)
  if (!keys.length) return <span key={k}>{'{}'}</span>
  return (
    <span key={k}>
      {'{\n'}
      {keys.map((key, i) => (
        <span key={key}>{pad}{'  '}<span className="j-key">{JSON.stringify(key)}</span>{': '}{node(v[key], ind + 1, 'v')}{i < keys.length - 1 ? ',\n' : '\n'}</span>
      ))}
      {pad}{'}'}
    </span>
  )
}

export default function JsonView({ value, className = '' }) {
  return (
    <pre className={`m-0 max-h-80 overflow-auto rounded-lg border border-white/10 bg-[#080d19] p-3.5 font-mono text-[12.5px] leading-relaxed text-slate-300 ${className}`}>
      {node(value, 0, 'root')}
    </pre>
  )
}
