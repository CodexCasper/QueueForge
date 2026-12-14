import { Component, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion'

/* ---------------- shared definitions ---------------- */
export const NODE_INFO = {
  producer: {
    title: 'Producers', color: '#3B82F6',
    body: 'Your API, cron jobs and webhooks call POST /api/jobs. Each job is a durable row with a JSONB payload, a priority from -100 to 100 and maxAttempts from 1 to 10.',
  },
  vault: {
    title: 'PostgreSQL Priority Vault', color: '#F59E0B',
    body: 'Workers claim the next ready job with FOR UPDATE SKIP LOCKED, ordered by priority then createdAt. Two workers can never take the same row, and nobody blocks on a locked one.',
  },
  workers: {
    title: 'Worker Fleet', color: '#06B6D4',
    body: 'Each claim sets a lease and bumps leaseVersion, a fencing token. If a worker dies, the lease expires and a reaper requeues the job. A late write from the zombie carries a stale token and is rejected.',
  },
  sink: {
    title: 'Completed Sink', color: '#10B981',
    body: 'Handlers that finish in time mark the job COMPLETED. Failed attempts go back to the vault with nextRunAt set by exponential backoff plus full jitter, so retries spread out instead of stampeding.',
  },
  dlq: {
    title: 'Dead-Letter Vault', color: '#F43F5E',
    body: 'A job that exhausts maxAttempts becomes FAILED and an immutable DeadLetterJob row is archived (onDelete: Restrict). An admin can read the error and replay it back to PENDING.',
  },
}

const P = [-6.4, 0, 0], V = [-2.3, 0, 0], S = [6.2, 1.7, 0], D = [6.2, -1.9, 0]
const W = [[2, 2.1, 0], [2, 0, 0], [2, -2.1, 0]]
const NODES = {
  producer: { pos: P, color: '#3B82F6', spin: 0.5 },
  vault: { pos: V, color: '#F59E0B', spin: 0.18 },
  workers: { pos: [2, 0, 0], color: '#06B6D4', spin: 0 },
  sink: { pos: S, color: '#10B981', spin: 0.6 },
  dlq: { pos: D, color: '#F43F5E', spin: 0.3 },
}
const PRIORITY_COLORS = ['#06B6D4', '#06B6D4', '#06B6D4', '#3B82F6', '#A78BFA']

const arc = (a, b, lift = 0.8, depth = 0.6) => {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b)
  const M = A.clone().add(B).multiplyScalar(0.5)
  M.y += lift; M.z += depth
  return new THREE.QuadraticBezierCurve3(A, M, B)
}

/* ---------------- 3D pieces ---------------- */
function Glass({ geometry, color, opacity = 0.2 }) {
  const edges = useMemo(() => new THREE.EdgesGeometry(geometry), [geometry])
  return (
    <>
      <mesh geometry={geometry}>
        <meshStandardMaterial color={color} transparent opacity={opacity} metalness={0.6} roughness={0.18} emissive={color} emissiveIntensity={0.35} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={color} transparent opacity={0.95} toneMapped={false} />
      </lineSegments>
    </>
  )
}

function Shape({ kind, color }) {
  const geos = useMemo(() => {
    switch (kind) {
      case 'producer': return [new THREE.OctahedronGeometry(0.95)]
      case 'vault': return [-0.62, 0, 0.62].map((y) => new THREE.CylinderGeometry(0.95, 0.95, 0.42, 6).translate(0, y, 0))
      case 'sink': return [new THREE.IcosahedronGeometry(0.95, 0)]
      case 'dlq': return [new THREE.BoxGeometry(1.35, 1.35, 1.35)]
      default: return [new THREE.BoxGeometry(1.2, 0.8, 1.2)]
    }
  }, [kind])
  return geos.map((g, i) => <Glass key={i} geometry={g} color={color} opacity={kind === 'dlq' ? 0.26 : 0.2} />)
}

function NodeMesh({ id, selected, onSelect }) {
  const def = NODES[id]
  const spin = useRef(null)
  const [hover, setHover] = useState(false)
  useFrame((_, dt) => {
    if (!spin.current) return
    spin.current.rotation.y += dt * def.spin
    const target = hover || selected ? 1.14 : 1
    spin.current.scale.x += (target - spin.current.scale.x) * 0.15
    spin.current.scale.y = spin.current.scale.z = spin.current.scale.x
  })
  const pick = (e) => { e.stopPropagation(); onSelect(id) }
  const over = (e) => { e.stopPropagation(); setHover(true); document.body.style.cursor = 'pointer' }
  const out = () => { setHover(false); document.body.style.cursor = '' }

  if (id === 'workers') {
    return (
      <group>
        {W.map((w, i) => (
          <group key={i} position={w}>
            <group ref={i === 1 ? spin : null} onClick={pick} onPointerOver={over} onPointerOut={out}>
              <Shape kind="worker" color={def.color} />
            </group>
            <pointLight color={def.color} intensity={selected ? 5 : 2} distance={5} />
          </group>
        ))}
      </group>
    )
  }
  return (
    <group position={def.pos}>
      <group ref={spin} onClick={pick} onPointerOver={over} onPointerOut={out}>
        <Shape kind={id} color={def.color} />
      </group>
      <pointLight color={def.color} intensity={selected ? 6 : 2.4} distance={6} />
    </group>
  )
}

function Rails() {
  const lines = useMemo(() => {
    const pts = (c) => c.getPoints(40)
    const list = [arc(P, V, 0.6)]
    W.forEach((w) => { list.push(arc(V, w, 0.7), arc(w, S, 0.9), arc(w, D, -0.4)) })
    return list.map((c) => new THREE.BufferGeometry().setFromPoints(pts(c)))
  }, [])
  return lines.map((g, i) => (
    <line key={i} geometry={g}>
      <lineBasicMaterial color="#1e3a5f" transparent opacity={0.55} />
    </line>
  ))
}

const POOL = 40
function Packets({ burst, poison, onStat }) {
  const group = useRef(null)
  const curves = useMemo(() => ({
    pv: arc(P, V, 0.6),
    vw: W.map((w) => arc(V, w, 0.7)),
    ws: W.map((w) => arc(w, S, 0.9)),
    wd: W.map((w) => arc(w, D, -0.4)),
    wv: W.map((w) => arc(w, V, 2.8, -0.8)),
  }), [])
  const pool = useMemo(() => Array.from({ length: POOL }, (_, i) => ({ i, active: false })), [])
  const queue = useRef([])
  const clock = useRef(0)
  const ambient = useRef(0.4)
  const first = useRef({ burst, poison })
  const stat = useRef(onStat)
  stat.current = onStat

  const spawn = (o) => {
    const p = pool.find((x) => !x.active)
    if (!p) return
    Object.assign(p, { active: true, stage: 'toV', curve: curves.pv, t: 0, speed: 0.5 + Math.random() * 0.22, fail: !!o.fail, attempts: 0, w: 0, hold: 0, big: !!o.big })
    const g = group.current?.children[p.i]
    if (g) {
      g.children.forEach((m) => m.material.color.set(o.color))
      g.scale.setScalar(o.big ? 1.7 : 1)
    }
  }

  useEffect(() => {
    if (burst === first.current.burst) return
    for (let i = 0; i < 12; i++) {
      queue.current.push({ at: clock.current + i * 0.14, o: { color: PRIORITY_COLORS[Math.floor(Math.random() * PRIORITY_COLORS.length)], fail: Math.random() < 0.12 } })
    }
  }, [burst])
  useEffect(() => {
    if (poison === first.current.poison) return
    queue.current.push({ at: clock.current, o: { color: '#F43F5E', fail: true, big: true } })
  }, [poison])

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05)
    clock.current += dt
    ambient.current -= dt
    if (ambient.current <= 0) {
      ambient.current = 0.9 + Math.random() * 0.8
      spawn({ color: PRIORITY_COLORS[Math.floor(Math.random() * PRIORITY_COLORS.length)], fail: Math.random() < 0.05 })
    }
    queue.current = queue.current.filter((q) => { if (q.at <= clock.current) { spawn(q.o); return false } return true })

    pool.forEach((p) => {
      const g = group.current?.children[p.i]
      if (!g) return
      g.visible = p.active
      if (!p.active) return
      const hold = p.stage === 'holdV' || p.stage === 'work'
      if (hold) {
        p.hold -= dt
        const base = p.stage === 'holdV' ? V : W[p.w]
        const a = clock.current * 6 + p.i
        g.position.set(base[0] + Math.cos(a) * 0.35, base[1] + Math.sin(a * 1.3) * 0.25, base[2] + 0.5 + Math.sin(a) * 0.2)
        if (p.hold > 0) return
        if (p.stage === 'holdV') {
          p.w = Math.floor(Math.random() * 3); p.stage = 'toW'; p.curve = curves.vw[p.w]; p.t = 0
        } else if (p.fail) {
          p.attempts += 1
          if (p.attempts >= 3) { p.stage = 'toD'; p.curve = curves.wd[p.w]; p.t = 0 }
          else { p.stage = 'retry'; p.curve = curves.wv[p.w]; p.t = 0; stat.current('retry') }
        } else { p.stage = 'toS'; p.curve = curves.ws[p.w]; p.t = 0 }
        return
      }
      p.t += dt * p.speed
      g.position.copy(p.curve.getPoint(Math.min(p.t, 1)))
      if (p.t < 1) return
      if (p.stage === 'toV') { p.stage = 'holdV'; p.hold = 0.35 }
      else if (p.stage === 'toW') { p.stage = 'work'; p.hold = 0.9 + Math.random() * 0.5 }
      else if (p.stage === 'retry') { p.stage = 'holdV'; p.hold = 0.5 + Math.random() * 1.6 }
      else if (p.stage === 'toS') { p.active = false; g.visible = false; stat.current('done') }
      else if (p.stage === 'toD') { p.active = false; g.visible = false; stat.current('dlq') }
    })
  })

  return (
    <group ref={group}>
      {pool.map((p) => (
        <group key={p.i} visible={false}>
          <mesh><sphereGeometry args={[0.13, 14, 14]} /><meshBasicMaterial color="#06B6D4" toneMapped={false} /></mesh>
          <mesh><sphereGeometry args={[0.3, 14, 14]} /><meshBasicMaterial color="#06B6D4" transparent opacity={0.22} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} /></mesh>
        </group>
      ))}
    </group>
  )
}

function World({ selected, onSelect, burst, poison, onStat }) {
  const rig = useRef(null)
  useFrame((state) => {
    if (!rig.current) return
    const t = state.clock.elapsedTime
    const tx = state.pointer.x * 0.38 + Math.sin(t * 0.25) * 0.08
    const ty = -state.pointer.y * 0.16 - 0.12
    rig.current.rotation.y += (tx - rig.current.rotation.y) * 0.05
    rig.current.rotation.x += (ty - rig.current.rotation.x) * 0.05
  })
  return (
    <>
      <ambientLight intensity={0.5} />
      <gridHelper args={[44, 44, '#0d3550', '#0a1d33']} position={[0, -3.4, 0]} />
      <group ref={rig}>
        <Rails />
        {Object.keys(NODES).map((id) => <NodeMesh key={id} id={id} selected={selected === id} onSelect={onSelect} />)}
        <Packets burst={burst} poison={poison} onStat={onStat} />
      </group>
    </>
  )
}

function SceneCanvas(props) {
  return (
    <Canvas camera={{ position: [0, 3.2, 13.5], fov: 44 }} dpr={[1, 1.75]} gl={{ antialias: true, alpha: true }} onPointerMissed={() => props.onSelect(null)}>
      <World {...props} />
    </Canvas>
  )
}

/* ---------------- CSS 3D fallback (no WebGL) ---------------- */
function SceneFallback({ selected, onSelect, burst, poison, onStat }) {
  const mx = useMotionValue(0), my = useMotionValue(0)
  const sx = useSpring(mx, { stiffness: 80, damping: 18 }), sy = useSpring(my, { stiffness: 80, damping: 18 })
  const ry = useTransform(sx, [-1, 1], [-18, 18]), rx = useTransform(sy, [-1, 1], [14, -14])
  const first = useRef({ burst, poison })
  useEffect(() => {
    if (burst === first.current.burst) return
    for (let i = 0; i < 10; i++) setTimeout(() => onStat(i % 6 === 5 ? 'retry' : 'done'), 400 + i * 160)
  }, [burst]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (poison === first.current.poison) return
    setTimeout(() => onStat('retry'), 600); setTimeout(() => onStat('retry'), 1500); setTimeout(() => onStat('dlq'), 2400)
  }, [poison]) // eslint-disable-line react-hooks/exhaustive-deps
  const items = [['producer', 'Producers'], ['vault', 'Vault'], ['workers', 'Workers'], ['sink', 'Sink'], ['dlq', 'DLQ']]
  return (
    <div className="flex h-full items-center justify-center" style={{ perspective: 900 }}
      onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); mx.set(((e.clientX - r.left) / r.width) * 2 - 1); my.set(((e.clientY - r.top) / e.height) * 2 - 1) }}>
      <motion.div style={{ rotateX: rx, rotateY: ry, transformStyle: 'preserve-3d' }} className="flex w-full items-center justify-around gap-2 px-4">
        {items.map(([id, label], i) => (
          <button key={id} onClick={() => onSelect(id)} aria-label={label}
            className="glass grid h-20 w-16 place-items-center rounded-xl text-[10px] font-semibold uppercase tracking-wider transition sm:h-24 sm:w-20"
            style={{ color: NODES[id].color, borderColor: selected === id ? NODES[id].color : undefined, transform: `translateZ(${(i % 2) * 40}px)`, boxShadow: `0 0 28px ${NODES[id].color}33` }}>
            {label}
          </button>
        ))}
      </motion.div>
      <div className="pointer-events-none absolute inset-x-8 top-1/2 h-px bg-gradient-to-r from-info via-run to-ok opacity-40" />
      {[0, 1, 2].map((i) => (
        <motion.i key={i} className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 rounded-full bg-run shadow-[0_0_14px_#06B6D4]"
          initial={{ left: '8%' }} animate={{ left: '90%' }} transition={{ duration: 4.5, repeat: Infinity, ease: 'linear', delay: i * 1.5 }} />
      ))}
    </div>
  )
}

/* ---------------- guard + public component ---------------- */
class Boundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { /* fall through to CSS 3D */ }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

export default function QueueScene3D(props) {
  const [gl, setGl] = useState(null)
  useEffect(() => {
    try {
      const c = document.createElement('canvas')
      setGl(!!(c.getContext('webgl2') || c.getContext('webgl')))
    } catch { setGl(false) }
  }, [])
  if (gl === null) return <div className="h-full w-full" />
  if (!gl) return <SceneFallback {...props} />
  return <Boundary fallback={<SceneFallback {...props} />}><SceneCanvas {...props} /></Boundary>
}
