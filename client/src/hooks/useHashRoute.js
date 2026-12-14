import { useCallback, useEffect, useState } from 'react'

// Names: "" = landing, "sign-in", "console". Only plain #name hashes are used.
const read = () => window.location.hash.replace(/^#/, '').split('/')[0]
export function useHashRoute() {
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const on = () => setRoute(read())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const go = useCallback((name) => {
    if (name) window.location.hash = name
    else history.replaceState(null, '', window.location.pathname + window.location.search)
    setRoute(name)
    window.scrollTo({ top: 0 })
  }, [])
  return [route, go]
}
