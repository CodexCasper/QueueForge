import { useEffect, useState } from 'react'
import LandingPage from './components/LandingPage'
import AuthView from './components/AuthView'
import DashboardOverview from './components/DashboardOverview'
import Logo from './components/ui/Logo'
import { ToastProvider, useToast } from './components/ui/Toasts'
import { api, setSessionExpiredHandler } from './lib/api'
import { useHashRoute } from './hooks/useHashRoute'

function Shell() {
  const toast = useToast()
  const [route, go] = useHashRoute()
  const [user, setUser] = useState(null)
  const [booting, setBooting] = useState(true)

  // Restore a session from the httpOnly refresh cookie. The access token itself is memory-only.
  useEffect(() => {
    let live = true
    api.restoreSession().then((u) => { if (live) { setUser(u); setBooting(false) } })
    return () => { live = false }
  }, [])

  useEffect(() => {
    setSessionExpiredHandler(() => { setUser(null); toast('Your session expired. Please sign in again.', 'warn'); go('sign-in') })
  }, [toast, go])

  const openConsole = () => go(user ? 'console' : 'sign-in')
  const logout = async () => { await api.logout(); setUser(null); go(''); toast('Signed out', 'info') }

  if (booting) {
    return <div className="grid min-h-screen place-items-center bg-obsidian"><div className="animate-pulse"><Logo size={44} /></div></div>
  }
  if (user && (route === 'console' || route === 'sign-in')) {
    return <DashboardOverview user={user} onLogout={logout} onHome={() => go('')} onUserUpdated={setUser}
      onPasswordChanged={() => { setUser(null); go('sign-in') }} />
  }
  if (route === 'sign-in' || route === 'console') {
    return <AuthView onBack={() => go('')} onAuthed={(u) => { setUser(u); go('console') }} />
  }
  return <LandingPage onSignIn={() => go(user ? 'console' : 'sign-in')} onConsole={openConsole} />
}

export default function App() {
  return <ToastProvider><Shell /></ToastProvider>
}
