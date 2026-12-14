import { useEffect, useState } from 'react'
import { Modal } from './ui/Layers'
import { Rel } from './ui/Badges'
import { api } from '../lib/api'
import { useToast } from './ui/Toasts'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const Alert = ({ children }) => children ? <div role="alert" className="mb-3 rounded-lg border border-bad/40 bg-bad/10 px-3 py-2.5 text-[13px] text-rose-200">{children}</div> : null

export default function ProfileModal({ open, user, onClose, onUpdated, onPasswordChanged }) {
  const toast = useToast()
  const [p, setP] = useState({ name: '', email: '' })
  const [pw, setPw] = useState({ cur: '', next: '', confirm: '' })
  const [pErr, setPErr] = useState('')
  const [wErr, setWErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open && user) { setP({ name: user.name, email: user.email }); setPw({ cur: '', next: '', confirm: '' }); setPErr(''); setWErr('') } }, [open, user])

  async function saveProfile() {
    setPErr('')
    if (!p.name.trim()) return setPErr('Name cannot be empty.')
    if (!EMAIL_RE.test(p.email)) return setPErr('Enter a valid email address.')
    setBusy(true)
    const r = await api.updateMe({ name: p.name.trim(), email: p.email })
    setBusy(false)
    if (r.ok) { onUpdated(r.data); toast('Profile updated'); onClose() } else setPErr(r.message || 'Could not update profile')
  }
  async function changePw() {
    setWErr('')
    if (pw.next.length < 8) return setWErr('New password must be at least 8 characters.')
    if (pw.next !== pw.confirm) return setWErr('New password and confirmation do not match.')
    setBusy(true)
    const r = await api.changePassword({ currentPassword: pw.cur, newPassword: pw.next })
    setBusy(false)
    if (r.ok) { toast('Password changed. All sessions were revoked, so please sign in again.'); onPasswordChanged() } else setWErr(r.message || 'Could not change password')
  }

  const F = (id, label, value, onChange, type = 'text', auto) => (
    <div className="mb-3.5"><label className="label" htmlFor={id}>{label}</label><input id={id} type={type} className="input" autoComplete={auto} value={value} onChange={onChange} /></div>
  )
  return (
    <Modal open={open} onClose={onClose} title={user?.name || 'Profile'}>
      {user && <>
        <div className="flex flex-wrap items-center gap-3 text-xs text-mut">
          <span className={`badge ${user.role === 'ADMIN' ? 'border-vio/30 bg-vio/10 text-vio' : 'border-info/30 bg-info/10 text-info'}`}>{user.role}</span>
          <span>Member since <Rel ts={user.createdAt} /></span>
        </div>
        <div>
          <h4 className="mb-3 mt-0 text-[13px] font-bold">Profile</h4>
          <Alert>{pErr}</Alert>
          {F('pf-name', 'Name', p.name, (e) => setP({ ...p, name: e.target.value }), 'text', 'name')}
          {F('pf-email', 'Email', p.email, (e) => setP({ ...p, email: e.target.value }), 'email', 'email')}
          <button className="btn btn-primary" disabled={busy} onClick={saveProfile}>Save profile</button>
        </div>
        <hr className="m-0 border-0 border-t border-white/10" />
        <div>
          <h4 className="mb-3 mt-0 text-[13px] font-bold">Change password</h4>
          <Alert>{wErr}</Alert>
          {F('pw-cur', 'Current password', pw.cur, (e) => setPw({ ...pw, cur: e.target.value }), 'password', 'current-password')}
          {F('pw-new', 'New password', pw.next, (e) => setPw({ ...pw, next: e.target.value }), 'password', 'new-password')}
          {F('pw-cf', 'Confirm new password', pw.confirm, (e) => setPw({ ...pw, confirm: e.target.value }), 'password', 'new-password')}
          <button className="btn" disabled={busy} onClick={changePw}>Update password</button>
          <p className="mb-0 mt-2.5 text-xs text-dim">Changing your password revokes every active session, including this one.</p>
        </div>
      </>}
    </Modal>
  )
}
