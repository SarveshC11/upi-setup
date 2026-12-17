import { useEffect, useState } from "react"
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { BarChart3Icon } from "lucide-react"

import { Panel } from "@/components/admin/panels"
import { api, type PolicyResult, type Results } from "@/lib/api"

const OURS = new Set(["sender_model", "guard", "guard_follow", "guard_follow_watch", "guard_follow_today", "full_system"])
const SHOW = ["today", "cooling_rbi_1h", "cooling_4h", "guard", "guard_follow_today", "sender_model", "full_system"]
const SHORT: Record<string, string> = {
  today: "Today (freeze after complaint)",
  cooling_rbi_1h: "1-hour delay > ₹10,000",
  cooling_4h: "4-hour delay, first payment",
  guard: "Guard only (layer 2)",
  guard_follow_today: "Guard + follow hop + complaints",
  sender_model: "Risk model only (layer 1)",
  full_system: "Full system (this project)",
}
const WHERE: { key: string; label: string; color: string }[] = [
  { key: "arrived_after_watch", label: "Arrived after watch (guard can act)", color: "#1a73e8" },
  { key: "before_watch_still_at_mule", label: "Still at the mule", color: "#34a853" },
  { key: "before_watch_in_next_account", label: "In the next account (tracing)", color: "#a142f4" },
  { key: "before_watch_already_cashed_out", label: "Already cashed out", color: "#fbbc04" },
  { key: "mule_never_watched", label: "Mule never watched", color: "#ea4335" },
]

function cost(p: PolicyResult): string {
  const parts: string[] = []
  if (p.honest_delayed_per_1000) parts.push(`${p.honest_delayed_per_1000.toFixed(0)}/1,000 honest payments delayed`)
  if (p.honest_step_up_per_1000) parts.push(`${p.honest_step_up_per_1000.toFixed(0)}/1,000 extra checks`)
  if (p.honest_hold_or_block_per_1000) parts.push(`${p.honest_hold_or_block_per_1000.toFixed(0)}/1,000 held`)
  if (p.honest_accounts_paused !== null && OURS.has(p.policy) && p.policy !== "sender_model")
    parts.push(`${p.honest_accounts_paused.toFixed(1)} honest accounts/period paused ~15 min (ordinary ${p.ordinary_accounts_paused?.toFixed(1) ?? "0"})`)
  return parts.join(" · ") || "no extra friction before a complaint"
}

export function ResultsPanel() {
  const [res, setRes] = useState<Results | null>(null)
  useEffect(() => { api.results().then(setRes).catch(() => setRes({ available: false, policies: [] })) }, [])
  if (!res) return <Panel title="Step 3: policies compared" icon={BarChart3Icon}><div className="text-[13px] text-[#5f6368]">Loading…</div></Panel>
  if (!res.available) return <Panel title="Step 3: policies compared" icon={BarChart3Icon}><div className="text-[13px] text-[#5f6368]">Run python -m eval.policy_comparison to generate the results.</div></Panel>

  const rows = SHOW.map((k) => res.policies.find((p) => p.policy === k)).filter((p): p is PolicyResult => Boolean(p))
    .map((p) => ({ ...p, name: SHORT[p.policy] ?? p.label, value: p.scam_money_stopped_pct ?? 0, range: `${p.scam_money_stopped_min?.toFixed(0)}–${p.scam_money_stopped_max?.toFixed(0)}%` }))
  const where = res.where_money_was ?? {}
  const total = WHERE.reduce((s, w) => s + (where[w.key] ?? 0), 0) || 1

  return (
    <Panel title="Step 3: how much scam money each policy stops" icon={BarChart3Icon}
      right={<span className="rounded-full bg-[#fef7e0] px-2.5 py-1 text-[11px] text-[#b06000]">synthetic data · {res.seeds}</span>}>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div>
          <div className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart data={rows} layout="vertical" margin={{ left: 8, right: 56, top: 4, bottom: 4 }} barCategoryGap={6}>
                <CartesianGrid horizontal={false} stroke="#eceff1" />
                <XAxis type="number" domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: "#5f6368" }} axisLine={false} tickLine={false} />
                <YAxis type="category" dataKey="name" width={200} tick={{ fontSize: 12, fill: "#3c4043" }} axisLine={false} tickLine={false} />
                <Tooltip cursor={{ fill: "#f1f3f4" }} content={({ active, payload }) => {
                  if (!active || !payload?.length) return null
                  const p = payload[0].payload as (typeof rows)[number]
                  return (
                    <div className="max-w-xs rounded-xl border border-[#dadce0] bg-white p-3 text-[12px] shadow-lg">
                      <div className="font-medium text-[#202124]">{p.name}</div>
                      <div className="text-[#3c4043]">Scam money stopped: <b>{p.value.toFixed(1)}%</b> (range {p.range} over 5 test periods)</div>
                      <div className="text-[#3c4043]">Takeover {p.takeover_pct?.toFixed(0)}% · manipulation {p.manipulation_pct?.toFixed(0)}%</div>
                      <div className="mt-1 text-[#5f6368]">Honest cost: {cost(p)}</div>
                    </div>
                  )
                }} />
                <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={22}>
                  {rows.map((r) => <Cell key={r.policy} fill={r.policy === "full_system" ? "#1a73e8" : OURS.has(r.policy) ? "#8ab4f8" : "#bdc1c6"} />)}
                  <LabelList dataKey="value" position="right" formatter={(v) => `${Number(v).toFixed(0)}%`} style={{ fontSize: 12, fill: "#202124", fontWeight: 500 }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-[#5f6368]">
            <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-[#bdc1c6]" /> today / proposed delays</span>
            <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-[#8ab4f8]" /> one layer of this project</span>
            <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-[#1a73e8]" /> full system</span>
          </div>
        </div>
        <div className="grid content-start gap-3 text-[12.5px]">
          <div className="font-medium text-[#202124]">Where the scam money was when the guard first watched a mule</div>
          <div className="flex h-5 overflow-hidden rounded-full">
            {WHERE.map((w) => <div key={w.key} style={{ width: `${((where[w.key] ?? 0) / total) * 100}%`, background: w.color }} title={`${w.label}: ${where[w.key]?.toFixed(1)}%`} className="border-r-2 border-white last:border-r-0" />)}
          </div>
          <div className="grid gap-1">
            {WHERE.map((w) => (
              <div key={w.key} className="flex items-center gap-2">
                <span className="size-2.5 shrink-0 rounded-sm" style={{ background: w.color }} />
                <span className="flex-1 text-[#3c4043]">{w.label}</span>
                <span className="font-mono text-[#202124]">{(where[w.key] ?? 0).toFixed(1)}%</span>
              </div>
            ))}
          </div>
          <p className="text-[12px] leading-relaxed text-[#5f6368]">
            Tracing the next hop can reach under 1% of the money: mule rings cash out within hours. The bottleneck is
            recognising mules earlier and more often. The full system wins because the payer-side model and the receiver-side
            guard catch different scams.
          </p>
        </div>
      </div>
    </Panel>
  )
}
