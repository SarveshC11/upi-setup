import { AnimatePresence, motion } from "motion/react"

import type { NetAccount, NetworkState } from "@/lib/api"
import { inr } from "@/lib/domain"
import type { NetNode, NetStory } from "@/lib/stories"

export interface Flight {
  id: string
  kind: "pay" | "move"
  from: string
  to: string
  amount: number
  bit?: number
  blocked?: boolean
  paused?: boolean
  traced?: boolean
}

const C = {
  bg: "#070b16",
  line: "#2a3550",
  blue: "#8ab4f8",
  blueHot: "#4c8dff",
  red: "#ff5c5c",
  amber: "#fbbc04",
  green: "#34d399",
  purple: "#c58af9",
  text: "#e8eaed",
  sub: "#9aa0a6",
}

const STATUS_COLOR: Record<string, string> = {
  normal: C.blue, watched: C.amber, paused: C.red, traced: C.purple, kyc_failed: C.red, kyc_cleared: C.green,
}

export function nodeIdFor(story: NetStory, account: string | null | undefined): string | null {
  if (!account) return null
  if (story.nodes.some((n) => n.id === account)) return account
  for (const c of story.crowds ?? []) if (account.startsWith(c.prefix)) return c.node
  return null
}

// ---------------------------------------------------------------- glyphs
function PhoneGlyph({ color, dim }: { color: string; dim?: boolean }) {
  return (
    <g opacity={dim ? 0.55 : 1}>
      <rect x={-15} y={-26} width={30} height={52} rx={7} fill="#111827" stroke={color} strokeWidth={1.6} />
      <rect x={-11} y={-20} width={22} height={36} rx={2.5} fill={color} opacity={0.18} />
      <circle cx={0} cy={21} r={1.8} fill={color} />
      <text x={0} y={3} textAnchor="middle" fontSize={13} fill={color} fontWeight={600}>₹</text>
    </g>
  )
}

// An original hooded-figure drawing for the attacker phones.
function HoodedGlyph() {
  return (
    <g>
      <rect x={-17} y={-28} width={34} height={56} rx={8} fill="#1a0b0f" stroke={C.red} strokeWidth={1.8} />
      <path d="M-11 18 C-11 2 -9 -14 0 -18 C9 -14 11 2 11 18 Z" fill="#2a0e14" stroke={C.red} strokeWidth={1.1} />
      <ellipse cx={0} cy={-3} rx={5.5} ry={7} fill="#05060a" />
      <circle cx={-2.2} cy={-4} r={1.1} fill={C.red} />
      <circle cx={2.2} cy={-4} r={1.1} fill={C.red} />
    </g>
  )
}

function AtmGlyph() {
  return (
    <g>
      <rect x={-22} y={-26} width={44} height={52} rx={6} fill="#141824" stroke={C.sub} strokeWidth={1.5} />
      <rect x={-15} y={-19} width={30} height={14} rx={2} fill={C.sub} opacity={0.25} />
      <rect x={-12} y={4} width={24} height={4} rx={2} fill={C.sub} />
      <text x={0} y={21} textAnchor="middle" fontSize={8} fill={C.sub} letterSpacing={1}>CASH</text>
    </g>
  )
}

function CrowdGlyph({ color }: { color: string }) {
  const dots = [[-14, -6], [0, -10], [14, -6], [-8, 6], [8, 6], [0, 16], [-18, 12], [18, 12]]
  return <g>{dots.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={4.5} fill={color} opacity={0.55} />)}</g>
}

function AccountGlyph({ color, shop }: { color: string; shop: boolean }) {
  return (
    <g>
      <circle r={40} fill="#0d1528" stroke={color} strokeWidth={2} />
      {shop ? (
        <g stroke={color} strokeWidth={2} fill="none">
          <path d="M-16 -4 L-12 -16 L12 -16 L16 -4 Z" />
          <path d="M-13 -4 V14 H13 V-4" />
          <path d="M-4 14 V4 H4 V14" />
        </g>
      ) : (
        <g stroke={color} strokeWidth={2} fill="none">
          <path d="M-18 -6 L0 -18 L18 -6 Z" />
          <path d="M-13 -4 V12 M-4 -4 V12 M4 -4 V12 M13 -4 V12" />
          <path d="M-19 15 H19" />
        </g>
      )}
    </g>
  )
}

// a cage that drops over a locked account, with a padlock that snaps shut
function Cage({ color }: { color: string }) {
  const bars = [-42, -28, -14, 0, 14, 28, 42]
  return (
    <motion.g initial={{ y: -160, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: "spring", stiffness: 140, damping: 14 }}>
      <rect x={-54} y={-58} width={108} height={8} rx={3} fill={color} />
      <rect x={-54} y={50} width={108} height={8} rx={3} fill={color} />
      {bars.map((x) => <rect key={x} x={x - 1.6} y={-52} width={3.2} height={104} rx={1.5} fill={color} opacity={0.9} />)}
      <g transform="translate(0 66)">
        <motion.path d="M-8 0 V-8 A8 8 0 0 1 8 -8 V0" fill="none" stroke={color} strokeWidth={3.5}
          initial={{ y: -7 }} animate={{ y: 0 }} transition={{ delay: 0.55, duration: 0.25 }} />
        <rect x={-12} y={0} width={24} height={18} rx={3} fill={color} />
        <circle cx={0} cy={8} r={2.5} fill="#070b16" />
      </g>
    </motion.g>
  )
}

function Tag({ y, text, color }: { y: number; text: string; color: string }) {
  const w = text.length * 6.4 + 18
  return (
    <motion.g initial={{ opacity: 0, y: y + 6 }} animate={{ opacity: 1, y }} transition={{ duration: 0.3 }}>
      <rect x={-w / 2} y={-11} width={w} height={20} rx={10} fill={color} />
      <text x={0} y={3.5} textAnchor="middle" fontSize={10.5} fontWeight={700} fill="#0b0f19" letterSpacing={0.6}>{text}</text>
    </motion.g>
  )
}

function ScoreRing({ score, threshold, color }: { score: number; threshold: number; color: string }) {
  const r = 48
  const frac = Math.min(1, score / threshold)
  const len = 2 * Math.PI * r
  return (
    <g transform="rotate(-90)">
      <circle r={r} fill="none" stroke="#1f2940" strokeWidth={5} />
      <motion.circle r={r} fill="none" stroke={color} strokeWidth={5} strokeLinecap="round" strokeDasharray={len}
        animate={{ strokeDashoffset: len * (1 - frac) }} transition={{ duration: 0.6 }} />
    </g>
  )
}

// ---------------------------------------------------------------- the view
export function NetworkView({ story, net, flight, focus, onSelect, pace = 1 }: {
  story: NetStory
  net: NetworkState | null
  flight: Flight | null
  focus: string
  onSelect: (id: string) => void
  pace?: number   // 1 = original speed, 2 = twice as slow
}) {
  const byId = new Map(story.nodes.map((n) => [n.id, n]))
  const acc = new Map<string, NetAccount>((net?.accounts ?? []).map((a) => [a.id, a]))
  const nodeAcc = (n: NetNode): NetAccount | undefined => acc.get(n.id)

  // edges seen so far (one per node pair)
  type Edge = { key: string; a: NetNode; b: NetNode; kind: "pay" | "move"; bit: boolean; blocked: boolean; paused: boolean; traced: boolean; count: number; amount: number; mins?: number }
  const edges = new Map<string, Edge>()
  for (const p of net?.payments ?? []) {
    const a = byId.get(nodeIdFor(story, p.from) ?? ""), b = byId.get(nodeIdFor(story, p.to) ?? "")
    if (!a || !b) continue
    const key = `${a.id}>${b.id}`
    const e = edges.get(key)
    edges.set(key, { key, a, b, kind: "pay", bit: Boolean(p.bit) || Boolean(e?.bit), blocked: !p.delivered && !(e && !e.blocked), paused: false, traced: false, count: (e?.count ?? 0) + 1, amount: (e?.amount ?? 0) + (p.delivered ? p.amount : 0) })
  }
  for (const t of net?.transfers ?? []) {
    const a = byId.get(nodeIdFor(story, t.from) ?? ""), b = byId.get(nodeIdFor(story, t.to) ?? "")
    if (!a || !b) continue
    const key = `${a.id}>${b.id}`
    const lastIn = (net?.payments ?? []).filter((p) => p.to === t.from && p.delivered && p.ts_minutes <= t.ts_minutes).at(-1)
    edges.set(key, { key, a, b, kind: "move", bit: false, blocked: false, paused: t.paused, traced: t.traced, count: 1, amount: t.amount, mins: lastIn ? Math.round(t.ts_minutes - lastIn.ts_minutes) : undefined })
  }
  // the possible routes not used yet, drawn faintly so the network is visible from the start
  const ghost: [NetNode, NetNode][] = []
  const hub = story.nodes.find((n) => n.role === "mule" || n.role === "shop")
  if (hub) {
    for (const n of story.nodes) {
      if (["victim", "customer", "troll", "crowd"].includes(n.role) && !edges.has(`${n.id}>${hub.id}`)) ghost.push([n, hub])
      if (["attacker", "supplier"].includes(n.role) && !edges.has(`${hub.id}>${n.id}`)) ghost.push([hub, n])
    }
    const atm = story.nodes.find((n) => n.role === "cashout")
    for (const n of story.nodes.filter((x) => x.role === "attacker"))
      if (atm && !edges.has(`${n.id}>${atm.id}`)) ghost.push([n, atm])
  }

  const g = net?.settings
  const f = flight && byId.get(nodeIdFor(story, flight.from) ?? "") && byId.get(nodeIdFor(story, flight.to) ?? "")
    ? { ...flight, a: byId.get(nodeIdFor(story, flight.from)!)!, b: byId.get(nodeIdFor(story, flight.to)!)! } : null
  const stopAt = (fl: NonNullable<typeof f>) => (fl.blocked || fl.paused ? 0.5 : 1)

  return (
    <svg viewBox="0 0 1000 560" className="block h-full w-full" role="img" aria-label="Payment network animation">
      <defs>
        <radialGradient id="nv-bg" cx="50%" cy="50%" r="70%">
          <stop offset="0%" stopColor="#13203d" />
          <stop offset="60%" stopColor="#0a1122" />
          <stop offset="100%" stopColor={C.bg} />
        </radialGradient>
        <pattern id="nv-dots" width="22" height="22" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="1" fill="#1d2a47" />
        </pattern>
        <filter id="nv-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="4" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        {/* for lines drawn in page space: an object-box filter makes perfectly horizontal lines vanish */}
        <filter id="nv-glow-line" filterUnits="userSpaceOnUse" x="0" y="0" width="1000" height="560">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        <filter id="nv-soft" x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="14" />
        </filter>
        <marker id="nv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0 0 L10 5 L0 10 z" fill="context-stroke" />
        </marker>
      </defs>
      <rect width="1000" height="560" fill="url(#nv-bg)" />
      <rect width="1000" height="560" fill="url(#nv-dots)" />

      {/* ghost routes */}
      {ghost.map(([a, b]) => (
        <line key={`g${a.id}${b.id}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={C.line} strokeWidth={1} strokeDasharray="3 6" />
      ))}

      {/* edges */}
      {[...edges.values()].map((e) => {
        const color = e.kind === "pay"
          ? (e.blocked ? C.red : e.bit ? "#ff8a80" : C.blue)
          : (e.paused ? C.red : e.traced ? C.purple : "#ffb74d")
        const mx = (e.a.x + e.b.x) / 2, my = (e.a.y + e.b.y) / 2
        return (
          <g key={e.key}>
            <motion.line x1={e.a.x} y1={e.a.y} x2={e.paused || e.blocked ? mx : e.b.x} y2={e.paused || e.blocked ? my : e.b.y}
              stroke={color} strokeWidth={e.kind === "move" ? 2.6 : 1.6} strokeOpacity={0.85}
              strokeDasharray={e.kind === "pay" && e.bit ? "6 4" : e.traced ? "2 5" : undefined}
              markerEnd={e.paused || e.blocked ? undefined : "url(#nv-arrow)"} filter="url(#nv-glow-line)"
              initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.5 * pace }} />
            {e.blocked && (
              <g transform={`translate(${mx} ${my})`}>
                <circle r={10} fill={C.red} />
                <path d="M-4 -4 L4 4 M4 -4 L-4 4" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" />
              </g>
            )}
            {e.kind === "move" && (
              <g transform={`translate(${mx} ${my - 14})`}>
                <rect x={-52} y={-11} width={104} height={20} rx={10} fill="#0b1220" stroke={color} strokeOpacity={0.6} />
                <text textAnchor="middle" y={3.5} fontSize={10.5} fill={C.text}>
                  ₹{inr(e.amount)}{e.mins !== undefined ? ` · ${e.mins} min` : ""}
                </text>
              </g>
            )}
            {e.paused && (
              <g transform={`translate(${mx} ${my + 14})`}>
                <rect x={-8} y={-2} width={16} height={12} rx={2} fill={C.red} />
                <path d="M-5 -2 V-6 A5 5 0 0 1 5 -6 V-2" fill="none" stroke={C.red} strokeWidth={2.4} />
              </g>
            )}
          </g>
        )
      })}

      {/* nodes */}
      {story.nodes.map((n) => {
        const a = nodeAcc(n)
        const status = a?.status ?? "normal"
        const color = STATUS_COLOR[status]
        const hubLike = n.role === "mule" || n.role === "shop"
        const sentBit = (net?.payments ?? []).some((p) => nodeIdFor(story, p.from) === n.id && p.bit)
        const blocked = (net?.payments ?? []).some((p) => nodeIdFor(story, p.from) === n.id && !p.delivered)
        const locked = status === "paused" || status === "kyc_failed"
        return (
          <g key={n.id} transform={`translate(${n.x} ${n.y})`} className="cursor-pointer" onClick={() => onSelect(n.id)}>
            {hubLike && <circle r={70} fill={color} opacity={0.13} filter="url(#nv-soft)" />}
            {n.id === focus && hubLike && g && <ScoreRing score={a?.guard_score ?? 0} threshold={g.score} color={color} />}
            {status === "watched" && (
              <motion.circle r={60} fill="none" stroke={C.amber} strokeWidth={2} strokeDasharray="10 8"
                animate={{ rotate: 360 }} transition={{ duration: 8, repeat: Infinity, ease: "linear" }} />
            )}
            {status === "traced" && <circle r={hubLike ? 60 : 36} fill="none" stroke={C.purple} strokeWidth={2} strokeDasharray="3 5" />}
            {status === "kyc_cleared" && <circle r={hubLike ? 58 : 34} fill="none" stroke={C.green} strokeWidth={2.5} />}
            <g filter="url(#nv-glow)">
              {hubLike ? <AccountGlyph color={color} shop={n.role === "shop"} />
                : n.role === "attacker" ? <HoodedGlyph />
                : n.role === "cashout" ? <AtmGlyph />
                : n.role === "crowd" ? <CrowdGlyph color={C.blue} />
                : <PhoneGlyph color={n.role === "troll" ? "#f6ae2d" : blocked ? C.red : C.blue} dim={!a && !sentBit} />}
            </g>
            {status === "traced" && !hubLike && (
              <g transform="translate(22 -24)"><rect x={-7} y={-2} width={14} height={11} rx={2} fill={C.purple} /><path d="M-4 -2 V-5 A4 4 0 0 1 4 -5 V-2" fill="none" stroke={C.purple} strokeWidth={2} /></g>
            )}
            {sentBit && !hubLike && (
              <g transform="translate(19 -27)">
                <circle r={9} fill={C.red} />
                <text y={3.5} textAnchor="middle" fontSize={10} fontWeight={700} fill="#fff">1</text>
              </g>
            )}
            {locked && <Cage color={status === "kyc_failed" ? "#ff3b3b" : C.red} />}
            {hubLike && status === "watched" && <Tag y={-82} text="ON WATCH" color={C.amber} />}
            {hubLike && status === "paused" && <Tag y={-82} text="TRANSFER LOCKED" color={C.red} />}
            {hubLike && status === "kyc_failed" && <Tag y={-82} text="KYC FAILED · LOCKED" color="#ff3b3b" />}
            {hubLike && status === "kyc_cleared" && <Tag y={-82} text="KYC PASSED · RELEASED" color={C.green} />}
            {hubLike && status === "normal" && (net?.transfers ?? []).some((t) => t.from === n.id && !t.was_paused) && (
              <Tag y={-82} text="NOT WATCHED · PAYMENT ALLOWED ✓" color={C.green} />
            )}
            {!hubLike && status === "traced" && <Tag y={-46} text={`TRACED ₹${inr(a?.held || a?.traced_to_hold || 0)}`} color={C.purple} />}
            {(() => {
              // payer phones: label on the left (edges leave to the right); others: below
              const left = ["victim", "customer", "troll"].includes(n.role)
              const y = hubLike ? (locked ? 102 : 62) : left ? -2 : 44
              return (
                <>
                  <text x={left ? -26 : 0} y={y} textAnchor={left ? "end" : "middle"} fontSize={hubLike ? 14 : 12} fontWeight={600} fill={C.text}>{n.label}</text>
                  {n.sub && <text x={left ? -26 : 0} y={y + (hubLike ? 15 : 14)} textAnchor={left ? "end" : "middle"} fontSize={10} fill={C.sub}>{n.sub}</text>}
                </>
              )
            })()}
            {hubLike && a && (
              <text y={hubLike ? (locked ? 132 : 92) : 0} textAnchor="middle" fontSize={10.5} fill={C.sub}>
                in ₹{inr(a.received)} · out ₹{inr(a.sent)}{a.held ? ` · held ₹${inr(a.held)}` : ""}
              </text>
            )}
          </g>
        )
      })}

      {/* the payment in flight */}
      <AnimatePresence>
        {f && (
          <motion.g key={f.id} exit={{ opacity: 0 }}>
            <motion.circle r={7} fill={f.kind === "pay" ? (f.bit ? "#ff8a80" : C.blueHot) : f.paused ? C.red : "#ffb74d"} filter="url(#nv-glow)"
              initial={{ cx: f.a.x, cy: f.a.y, opacity: 1 }}
              animate={{ cx: f.a.x + (f.b.x - f.a.x) * stopAt(f), cy: f.a.y + (f.b.y - f.a.y) * stopAt(f), opacity: stopAt(f) < 1 ? 1 : [1, 1, 0] }}
              transition={{ duration: 1.0 * pace, ease: "easeInOut", opacity: { duration: 1.6 * pace, times: [0, 0.6, 1] } }} />
            <motion.text initial={{ x: f.a.x, y: f.a.y - 12, opacity: 0 }}
              animate={{ x: f.a.x + (f.b.x - f.a.x) * stopAt(f), y: f.a.y + (f.b.y - f.a.y) * stopAt(f) - 12, opacity: [0, 1, 1, 0] }}
              transition={{ duration: 1.0 * pace, opacity: { duration: 1.8 * pace, times: [0, 0.15, 0.7, 1] } }} textAnchor="middle" fontSize={11} fontWeight={600} fill={C.text}>
              ₹{inr(f.amount)}
            </motion.text>
            {f.kind === "pay" && !f.blocked && (
              <motion.text x={f.b.x + 34} textAnchor="middle" fontSize={22} fontWeight={800}
                fill={f.bit ? "#ff6b6b" : C.sub} filter="url(#nv-glow)"
                initial={{ y: f.b.y - 30, opacity: 0, scale: 0.6 }} animate={{ y: f.b.y - 70, opacity: [0, 1, 1, 0], scale: 1 }}
                transition={{ delay: 0.95 * pace, duration: 1.6 * pace }}>
                {f.bit ? "+1" : "+0"}
              </motion.text>
            )}
            {f.blocked && (
              <motion.text x={(f.a.x + f.b.x) / 2} y={(f.a.y + f.b.y) / 2 - 22} textAnchor="middle" fontSize={12} fontWeight={700} fill={C.red}
                initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 1, 0] }} transition={{ delay: 0.9 * pace, duration: 2 * pace }}>
                BLOCKED AT THE PAYER (LAYER 1)
              </motion.text>
            )}
            {f.paused && (
              <motion.text x={(f.a.x + f.b.x) / 2} y={(f.a.y + f.b.y) / 2 - 30} textAnchor="middle" fontSize={12} fontWeight={700}
                fill={f.traced ? C.purple : C.red} initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 1, 0] }} transition={{ delay: 0.9 * pace, duration: 2.2 * pace }}>
                {f.traced ? "HELD: TRACED MONEY" : "PAUSED BY THE GUARD"}
              </motion.text>
            )}
          </motion.g>
        )}
      </AnimatePresence>
    </svg>
  )
}
