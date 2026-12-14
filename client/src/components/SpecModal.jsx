import { ExternalLink } from 'lucide-react'
import { Modal } from './ui/Layers'
import { openApiUrl } from '../lib/api'

const EP = [['GET', '/health', 'Public'], ['POST', '/api/auth/register', 'Public'], ['POST', '/api/auth/login', 'Public'], ['POST', '/api/auth/refresh', 'Cookie'], ['POST', '/api/auth/logout', 'Cookie'],
  ['GET', '/api/users/me', 'Bearer'], ['PATCH', '/api/users/me', 'Bearer'], ['PATCH', '/api/users/change-password', 'Bearer'],
  ['POST', '/api/jobs', 'Bearer'], ['GET', '/api/jobs', 'Bearer'], ['GET', '/api/jobs/:id', 'Bearer'], ['PATCH', '/api/jobs/:id/retry', 'Bearer'],
  ['GET', '/api/workers', 'ADMIN'], ['GET', '/api/dlq', 'ADMIN'], ['PATCH', '/api/dlq/:id/replay', 'ADMIN'], ['DELETE', '/api/dlq/:id', 'ADMIN'], ['GET', '/api/metrics', 'ADMIN'], ['GET', '/metrics', 'ADMIN'], ['GET', '/openapi.yaml', 'Public']]
const M = { GET: 'text-ok', POST: 'text-info', PATCH: 'text-wait', DELETE: 'text-bad' }
const A = { ADMIN: 'border-vio/30 bg-vio/10 text-vio', Public: 'border-slate-500/30 bg-slate-500/10 text-slate-400', Bearer: 'border-info/30 bg-info/10 text-info', Cookie: 'border-wait/30 bg-wait/10 text-wait' }

export default function SpecModal({ open, onClose }) {
  return (
    <Modal open={open} onClose={onClose} title="REST API contract">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-[13px] text-mut">Full OpenAPI 3.0.3 schema served at <code className="font-mono text-slate-200">{openApiUrl}</code>.</p>
        <a href={openApiUrl} target="_blank" rel="noreferrer" className="btn btn-sm btn-primary">Open YAML<ExternalLink size={12} /></a>
      </div>
      <div>
        {EP.map(([m, p, a]) => (
          <div key={m + p} className="grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-white/5 py-2 font-mono text-xs last:border-0">
            <b className={M[m]}>{m}</b><span className="break-words">{p}</span><span className={`badge ${A[a]}`}>{a}</span>
          </div>
        ))}
      </div>
    </Modal>
  )
}
