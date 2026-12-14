import { createContext, useCallback, useContext, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, X, AlertTriangle, Info } from 'lucide-react'

const Ctx = createContext(() => {})
export const useToast = () => useContext(Ctx)

const KINDS = {
  ok: { c: 'border-l-ok text-ok', I: Check },
  err: { c: 'border-l-bad text-bad', I: X },
  warn: { c: 'border-l-wait text-wait', I: AlertTriangle },
  info: { c: 'border-l-info text-info', I: Info },
}

export function ToastProvider({ children }) {
  const [items, setItems] = useState([])
  const push = useCallback((message, kind = 'ok') => {
    const id = Math.random().toString(36).slice(2)
    setItems((l) => [...l.slice(-3), { id, message, kind }])
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), 3800)
  }, [])
  return (
    <Ctx.Provider value={push}>
      {children}
      <div
        className="pointer-events-none fixed bottom-4 right-4 z-[90] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2"
        style={{ paddingBottom: 'env(safe-area-inset-bottom,0px)' }}
        role="status" aria-live="polite"
      >
        <AnimatePresence>
          {items.map((t) => {
            const { c, I } = KINDS[t.kind] || KINDS.ok
            return (
              <motion.div
                key={t.id} layout
                initial={{ opacity: 0, y: 14, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 24 }}
                className={`glass pointer-events-auto flex items-start gap-3 rounded-xl border-l-[3px] px-3.5 py-3 text-[13px] shadow-2xl ${c}`}
              >
                <I size={16} className="mt-0.5 shrink-0" />
                <span className="text-slate-100">{t.message}</span>
              </motion.div>
            )
          })}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  )
}
