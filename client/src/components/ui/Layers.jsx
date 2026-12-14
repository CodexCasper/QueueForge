import { useEffect, useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { X } from 'lucide-react'

function useEscape(open, onClose) {
  useEffect(() => {
    if (!open) return
    const h = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
}

/** Slide-over drawer from the right. */
export function Drawer({ open, onClose, title, subtitle, children, footer }) {
  useEscape(open, onClose)
  const ref = useRef(null)
  useEffect(() => { if (open) setTimeout(() => ref.current?.querySelector('[data-autofocus]')?.focus(), 120) }, [open])
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[70] bg-[#03060c]/65 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          <motion.aside
            ref={ref} role="dialog" aria-label={title}
            initial={{ x: 60, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 60, opacity: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 36 }}
            className="glass absolute inset-y-0 right-0 flex w-[min(600px,100%)] flex-col !rounded-none !border-y-0 !border-r-0 shadow-[-30px_0_60px_rgba(0,0,0,.45)]"
            style={{ paddingTop: 'env(safe-area-inset-top,0px)' }}
          >
            <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
              <div className="min-w-0 flex-1">
                <h3 className="m-0 break-words font-display text-[15px] font-bold">{title}</h3>
                {subtitle && <div className="mt-0.5 break-all font-mono text-[11px] text-dim">{subtitle}</div>}
              </div>
              <button className="btn btn-ghost !p-2" aria-label="Close" onClick={onClose}><X size={16} /></button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5">{children}</div>
            {footer && <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-white/10 px-5 py-3.5" style={{ paddingBottom: 'calc(0.875rem + env(safe-area-inset-bottom,0px))' }}>{footer}</div>}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function Modal({ open, onClose, title, children }) {
  useEscape(open, onClose)
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#03060c]/65 p-4 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          <motion.div role="dialog" aria-label={title} initial={{ y: 18, scale: 0.97, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: 10, scale: 0.97, opacity: 0 }}
            className="glass flex max-h-full w-[min(560px,100%)] flex-col rounded-2xl shadow-2xl">
            <div className="flex items-center gap-3 border-b border-white/10 px-5 py-4">
              <h3 className="m-0 flex-1 font-display text-[15px] font-bold">{title}</h3>
              <button className="btn btn-ghost !p-2" aria-label="Close" onClick={onClose}><X size={16} /></button>
            </div>
            <div className="flex flex-col gap-5 overflow-y-auto p-5">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
