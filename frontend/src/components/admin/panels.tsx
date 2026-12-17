import { motion } from "motion/react"
import { CpuIcon, EyeIcon, ListChecksIcon, LockIcon, RadioIcon, ScaleIcon, ShieldCheckIcon } from "lucide-react"

import type { DecisionV3, EngineInfo, NetAccount, NetworkState, PaymentV3 } from "@/lib/api"
import { inr } from "@/lib/domain"
import { minutesToClock } from "@/lib/stories"

export function Panel({ title, icon: Icon, right, children, className = "" }: {
  title: string
  icon?: typeof CpuIcon
  right?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <section className={`flex min-w-0 flex-col rounded-3xl border border-[#e3e6eb] bg-white p-5 shadow-[0_1px_2px_rgb(60_64_67/0.06)] ${className}`}>
      <div className="mb-3 flex items-center gap-2">
        {Icon && <span className="grid size-8 place-items-center rounded-xl bg-[#e8f0fe] text-[#1a73e8]"><Icon className="size-4" /></span>}
        <h2 className="text-[15px] font-medium text-[#202124]">{title}</h2>
        <div className="ml-auto">{right}</div>
      </div>
      {children}
    </section>
  )
}

const BANDS = [
  { tier: "0", from: 0, to: 25, color: "#34a853", label: "Approve" },
  { tier: "1", from: 25, to: 50, color: "#1a73e8", label: "Extra check" },
  { tier: "2", from: 50, to: 75, color: "#fbbc04", label: "Hold" },
  { tier: "3", from: 75, to: 100, color: "#ea4335", label: "Block" },
]
export const TIER_LABEL: Record<string, string> = { "0": "Approved (PIN only)", "1": "Extra check (fingerprint)", "2": "Hold and confirm", "3": "Blocked" }
export const TIER_COLOR: Record<string, string> = { "0": "#188038", "1": "#1a73e8", "2": "#e37400", "3": "#d93025" }

// 0-100 gauge whose coloured bands are exactly the tiers
export function RiskGauge({ score, tier }: { score: number; tier: string }) {
  const cx = 110, cy = 104, r = 84
  const pt = (v: number, rr = r) => {
    const a = Math.PI * (1 - v / 100)
    return [cx + rr * Math.cos(a), cy - rr * Math.sin(a)]
  }
  const arc = (a: number, b: number) => {
    const [x1, y1] = pt(a), [x2, y2] = pt(b)
    return `M${x1} ${y1} A${r} ${r} 0 0 1 ${x2} ${y2}`
  }
  return (
    <svg viewBox="0 0 220 146" className="w-full max-w-[240px]" role="img" aria-label={`Risk score ${score} of 100`}>
      {BANDS.map((b) => <path key={b.tier} d={arc(b.from + 0.8, b.to - 0.8)} stroke={b.color} strokeWidth={14} fill="none" strokeLinecap="butt" opacity={b.tier === tier ? 1 : 0.28} />)}
      {[25, 50, 75].map((v) => { const [x, y] = pt(v, r + 13); return <text key={v} x={x} y={y + 3} fontSize={9} textAnchor="middle" fill="#5f6368">{v}</text> })}
      <motion.line x1={cx} y1={cy} stroke="#202124" strokeWidth={3} strokeLinecap="round"
        initial={{ x2: pt(0, r - 22)[0], y2: pt(0, r - 22)[1] }} animate={{ x2: pt(score, r - 22)[0], y2: pt(score, r - 22)[1] }}
        transition={{ type: "spring", stiffness: 70, damping: 14 }} />
      <circle cx={cx} cy={cy} r={6} fill="#202124" />
      <text x={cx} y={cy + 38} textAnchor="middle" fontSize={30} fontWeight={600} fill="#202124">{score}</text>
    </svg>
  )
}

const CONTEXT_KEYS: Record<string, string> = { on_call: "on a call", remote: "screen sharing", link: "opened from a link", qr_new_payee: "QR to a new payee", collect: "collect request" }

export function Inspector({ d, p, info, source }: { d: DecisionV3 | null; p: PaymentV3 | null; info: EngineInfo | null; source: string | null }) {
  if (!d || !p) {
    return (
      <Panel title="Decision inspector" icon={CpuIcon}>
        <div className="text-[13px] text-[#5f6368]">Run a story or score a payment. Every decision is explained here.</div>
      </Panel>
    )
  }
  const maxImpact = Math.max(1, ...d.reasons.map((r) => r.impact))
  const ctx = [p.on_call && "on_call", p.remote && "remote", p.started_from === "link" && "link", p.started_from === "qr" && p.new_payee && "qr_new_payee", p.is_collect && "collect"].filter(Boolean) as string[]
  return (
    <Panel title="Decision inspector" icon={CpuIcon} right={source && <span className="text-[11px] text-[#5f6368]">{source}</span>}>
      <div className="grid grid-cols-[170px_minmax(0,1fr)] items-start gap-4">
        <div className="grid justify-items-center gap-1">
          <RiskGauge score={d.risk_score} tier={d.tier} />
          <span className="rounded-full px-3 py-1 text-center text-[11.5px] font-medium text-white" style={{ background: TIER_COLOR[d.tier] }}>Tier {d.tier} · {TIER_LABEL[d.tier]}</span>
          <div className="mt-1 text-center text-[11px] text-[#5f6368]">₹{inr(p.amount)} · usual ₹{inr(p.median)}</div>
        </div>
        <div className="grid gap-2 text-[12.5px]">
          <Row label="Decided by" value={<b className="text-[#202124]">{d.decided_by}</b>} />
          {d.score_note && <div className="rounded-lg bg-[#fef7e0] px-2 py-1 text-[11.5px] text-[#b06000]">{d.score_note}</div>}
          {d.fallback_reason && <div className="rounded-lg bg-[#fce8e6] px-2 py-1 text-[11.5px] text-[#c5221f]">Rules took over: {d.fallback_reason}</div>}
          <Row label="Raw model output" value={<span className="font-mono">{d.risk === null ? "–" : d.risk.toFixed(4)}</span>} hint="not a fraud probability" />
          {info?.tier_thresholds && <Row label="Model cut-offs" value={<span className="font-mono">{["1", "2", "3"].map((t) => info.tier_thresholds![t].toFixed(3)).join(" / ")}</span>} />}
          <Row label="Rules backup" value={<span>{d.rules.score} pts → tier {d.rules.tier}</span>} hint={`floor ${info?.rules_floor_from ?? 70}`} />
          <Row label="Evidence" value={<span className="capitalize">{d.evidence}</span>} />
          <div className={`mt-1 flex items-center gap-2 rounded-xl p-2 ${d.manipulation_bit ? "bg-[#fce8e6]" : "bg-[#f1f3f4]"}`}>
            <span className={`grid size-8 place-items-center rounded-lg text-[16px] font-bold text-white ${d.manipulation_bit ? "bg-[#d93025]" : "bg-[#9aa0a6]"}`}>{d.manipulation_bit}</span>
            <div className="text-[11.5px] leading-snug text-[#3c4043]">
              <b>Manipulation bit.</b> Context: {ctx.length ? ctx.map((k) => CONTEXT_KEYS[k]).join(", ") : "none"}; risk {d.risk_score >= 25 ? "≥" : "<"} tier-1 cut-off. Only this one bit leaves the phone.
            </div>
          </div>
        </div>
      </div>
      <div className="mt-4 grid gap-2">
        <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#3c4043]"><ListChecksIcon className="size-3.5" /> Why: how much the risk drops if each signal were off</div>
        {d.reasons.length === 0 && <div className="text-[12px] text-[#5f6368]">No risk signals on.</div>}
        {d.reasons.map((r) => (
          <div key={r.key} className="grid gap-0.5">
            <div className="flex justify-between gap-2 text-[12px]"><span className="text-[#202124]">{r.label}</span><span className="font-mono text-[#5f6368]">+{r.impact.toFixed(1)} {r.unit === "risk points" ? "pts" : r.unit}</span></div>
            <div className="h-1.5 rounded-full bg-[#f1f3f4]"><motion.div className="h-full rounded-full bg-[#1a73e8]" initial={{ width: 0 }} animate={{ width: `${(r.impact / maxImpact) * 100}%` }} /></div>
            <div className="text-[11.5px] text-[#5f6368]">{r.advice}</div>
          </div>
        ))}
      </div>
    </Panel>
  )
}

function Row({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-dashed border-[#e3e6eb] pb-1">
      <span className="whitespace-nowrap text-[#5f6368]">{label}</span>
      <span className="text-right text-[#202124]">{value}{hint && <span className="block text-[10.5px] text-[#9aa0a6]">{hint}</span>}</span>
    </div>
  )
}

function Meter({ label, value, need, fmt, met }: { label: string; value: number; need: number; fmt: (v: number) => string; met: boolean }) {
  const frac = Math.min(1, need ? value / need : 0)
  return (
    <div className="grid gap-1">
      <div className="flex justify-between text-[12px]"><span className="text-[#3c4043]">{label}</span><span className="font-mono text-[#5f6368]">{fmt(value)} / {fmt(need)}</span></div>
      <div className="h-2.5 rounded-full bg-[#f1f3f4]">
        <motion.div className="h-full rounded-full" style={{ background: met ? "#fbbc04" : "#8ab4f8" }} animate={{ width: `${frac * 100}%` }} transition={{ duration: 0.5 }} />
      </div>
    </div>
  )
}

const STATE_TEXT: Record<string, { label: string; cls: string; icon: typeof EyeIcon }> = {
  normal: { label: "Normal", cls: "bg-[#e6f4ea] text-[#137333]", icon: ShieldCheckIcon },
  watched: { label: "On watch (silent)", cls: "bg-[#fef7e0] text-[#b06000]", icon: EyeIcon },
  paused: { label: "Transfer locked", cls: "bg-[#fce8e6] text-[#c5221f]", icon: LockIcon },
  traced: { label: "Traced money held", cls: "bg-[#f3e8fd] text-[#8430ce]", icon: RadioIcon },
  kyc_failed: { label: "KYC failed · locked", cls: "bg-[#fce8e6] text-[#c5221f]", icon: LockIcon },
  kyc_cleared: { label: "KYC passed · released", cls: "bg-[#e6f4ea] text-[#137333]", icon: ShieldCheckIcon },
}

export function GuardMeter({ net, account, label }: { net: NetworkState | null; account: string; label: string }) {
  const a: NetAccount | undefined = net?.accounts.find((x) => x.id === account)
  const g = net?.settings
  const st = STATE_TEXT[a?.status ?? "normal"]
  const last = net?.transfers.filter((t) => t.from === account).at(-1)
  return (
    <Panel title="Account guard" icon={ScaleIcon}
      right={<span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium ${st.cls}`}><st.icon className="size-3.5" /> {st.label}</span>}>
      <div className="mb-2 text-[12.5px] text-[#3c4043]"><b>{label}</b> <span className="font-mono text-[11px] text-[#5f6368]">({account})</span></div>
      {g && (
        <div className="grid gap-2.5">
          <Meter label="Pooled score of manipulation bits" value={a?.guard_score ?? 0} need={g.score} fmt={(v) => v.toFixed(1)} met={(a?.guard_score ?? 0) >= g.score} />
          <Meter label="Different payers with a bit" value={a?.flagged_payers ?? 0} need={g.payers} fmt={(v) => String(Math.round(v))} met={(a?.flagged_payers ?? 0) >= g.payers} />
          <Meter label="Share of its payers with a bit" value={(a?.flagged_share ?? 0) * 100} need={g.share * 100} fmt={(v) => `${Math.round(v)}%`} met={(a?.flagged_share ?? 0) >= g.share} />
          <div className="grid grid-cols-3 gap-2 pt-1 text-center">
            <Stat label="Received" value={`₹${inr(a?.received ?? 0)}`} />
            <Stat label="Sent on" value={`₹${inr(a?.sent ?? 0)}`} />
            <Stat label="Held" value={`₹${inr(a?.held ?? 0)}`} hot={Boolean(a?.held)} />
          </div>
          {a?.watch_since !== null && a?.watch_since !== undefined && (
            <div className="text-[11.5px] text-[#5f6368]">Watch started {minutesToClock(a.watch_since)} · lasts {g.watch_hours} h after the last trip. The account holder notices nothing; money can still come in.</div>
          )}
          {last && (
            <div className="rounded-xl bg-[#f8f9fa] p-2 text-[11.5px] text-[#3c4043]">
              Last transfer out ₹{inr(last.amount)}: pass-through <b>{Math.round(last.pass_through * 100)}%</b> of the last {g.window_hours} h income (pause from {Math.round(g.pass_through * 100)}%)
              {" → "}<b className={last.paused ? "text-[#c5221f]" : last.released ? "text-[#137333]" : "text-[#137333]"}>{last.paused ? "paused" : last.released ? "released by KYC" : "allowed"}</b>
              {last.hold_reason && <div className="text-[#5f6368]">{last.hold_reason}</div>}
            </div>
          )}
          <div className="text-[11px] leading-snug text-[#9aa0a6]">
            Each bit weighs min(1, amount/₹{inr(g.full_weight_amount)}), fades with a {g.half_life_hours} h half-life, one per payer. Watch needs all three bars full.
          </div>
        </div>
      )}
    </Panel>
  )
}

function Stat({ label, value, hot }: { label: string; value: string; hot?: boolean }) {
  return (
    <div className={`rounded-xl p-2 ${hot ? "bg-[#fce8e6]" : "bg-[#f8f9fa]"}`}>
      <div className={`text-[14px] font-medium ${hot ? "text-[#c5221f]" : "text-[#202124]"}`}>{value}</div>
      <div className="text-[10.5px] text-[#5f6368]">{label}</div>
    </div>
  )
}
