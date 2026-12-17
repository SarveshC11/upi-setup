import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion } from "motion/react"
import {
  ActivityIcon, BanIcon, BellRingIcon, CpuIcon, EyeIcon, FastForwardIcon, LayersIcon, LockIcon, NetworkIcon,
  PauseIcon, PlayIcon, PlusIcon, RotateCcwIcon, ScrollTextIcon, SendIcon, ShieldCheckIcon, SkipForwardIcon,
  SmartphoneIcon, VideoIcon, WalletIcon,
} from "lucide-react"

import { KycModal, type KycProfile } from "@/components/admin/kyc-modal"
import { nodeIdFor, NetworkView, type Flight } from "@/components/admin/network-view"
import { GuardMeter, Inspector, Panel, TIER_COLOR } from "@/components/admin/panels"
import { ResultsPanel } from "@/components/admin/results-panel"
import { ReportBox } from "@/components/report-box"
import { api, type DecisionV3, type EngineInfo, type NetworkState, type PaymentV3 } from "@/lib/api"
import { inr, NORMAL_V3 } from "@/lib/domain"
import { APP_STORIES, minutesToClock, NET_STORIES, type NetStep, type NetStory } from "@/lib/stories"

type Tone = "info" | "bit" | "block" | "watch" | "lock" | "ok" | "trace" | "alert"
interface LogItem { id: number; t: number; text: string; tone: Tone; detail?: string }

const TONE: Record<Tone, { color: string; icon: typeof EyeIcon }> = {
  info: { color: "#5f6368", icon: ActivityIcon },
  bit: { color: "#d93025", icon: SmartphoneIcon },
  block: { color: "#d93025", icon: BanIcon },
  watch: { color: "#e37400", icon: EyeIcon },
  lock: { color: "#d93025", icon: LockIcon },
  ok: { color: "#188038", icon: ShieldCheckIcon },
  trace: { color: "#8430ce", icon: NetworkIcon },
  alert: { color: "#1a73e8", icon: BellRingIcon },
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const EXTRA_SCAMS: { scam: string; payment: PaymentV3 }[] = [
  { scam: "fake courier call", payment: { ...NORMAL_V3, amount: 3200, median: 1100, new_payee: true, on_call: true, payee_age_days: 1800 } },
  { scam: "'scan to receive' QR", payment: { ...NORMAL_V3, amount: 2800, median: 900, new_payee: true, on_call: true, started_from: "qr", payee_age_days: 1800 } },
  { scam: "fake KYC link", payment: { ...NORMAL_V3, amount: 1999, median: 800, new_payee: true, started_from: "link", payee_age_days: 1800 } },
  { scam: "job-offer 'fee'", payment: { ...NORMAL_V3, amount: 4500, median: 1500, new_payee: true, on_call: true, payee_age_days: 1800 } },
]

function Kpi({ icon: Icon, label, value, sub, tone = "#1a73e8" }: { icon: typeof EyeIcon; label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="flex items-center gap-3 rounded-3xl border border-[#e3e6eb] bg-white p-4 shadow-[0_1px_2px_rgb(60_64_67/0.06)]">
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl" style={{ background: `${tone}1a`, color: tone }}><Icon className="size-5" /></span>
      <div className="min-w-0">
        <div className="text-[12px] text-[#5f6368]">{label}</div>
        <motion.div key={value} initial={{ opacity: 0.4, y: 4 }} animate={{ opacity: 1, y: 0 }} className="text-[22px] leading-tight font-medium text-[#202124] tabular">{value}</motion.div>
        {sub && <div className="line-clamp-2 text-[11px] leading-snug text-[#9aa0a6]">{sub}</div>}
      </div>
    </div>
  )
}

export function Dashboard() {
  const [story, setStory] = useState<NetStory>(NET_STORIES[0])
  const [stepIdx, setStepIdx] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [busy, setBusy] = useState(false)
  const [net, setNet] = useState<NetworkState | null>(null)
  const [flight, setFlight] = useState<Flight | null>(null)
  const [log, setLog] = useState<LogItem[]>([])
  const [said, setSaid] = useState<string | null>(null)
  const [last, setLast] = useState<{ d: DecisionV3; p: PaymentV3; source: string } | null>(null)
  const [alerts, setAlerts] = useState(false)
  const [kyc, setKyc] = useState<{ account: string; label: string; auto: boolean } | null>(null)
  const [muleType, setMuleType] = useState<KycProfile>("fake")
  const [info, setInfo] = useState<EngineInfo | null>(null)
  const [focus, setFocus] = useState("mule")
  const [extra, setExtra] = useState(0)
  const [single, setSingle] = useState(APP_STORIES[4].id)
  const [error, setError] = useState<string | null>(null)
  const logId = useRef(0)

  const hub = useMemo(() => story.nodes.find((n) => n.role === "mule" || n.role === "shop")!, [story])
  const label = useCallback((id: string | null | undefined) => {
    const n = story.nodes.find((x) => x.id === nodeIdFor(story, id))
    return n ? (n.role === "crowd" ? "a customer" : n.label) : (id ?? "?")
  }, [story])
  const push = useCallback((t: number, text: string, tone: Tone, detail?: string) => {
    setLog((l) => [{ id: ++logId.current, t, text, tone, detail }, ...l].slice(0, 60))
  }, [])

  const restart = useCallback(async (s: NetStory) => {
    setPlaying(false); setBusy(true); setError(null)
    try {
      await api.resetGuard()
      setStory(s); setStepIdx(0); setFlight(null); setLog([]); setSaid(null); setAlerts(false); setKyc(null); setExtra(0)
      setFocus(s.nodes.find((n) => n.role === "mule" || n.role === "shop")!.id)
      setNet(await api.network())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    api.v3Info().then(setInfo).catch(() => setInfo(null))
    const id = setTimeout(() => { restart(NET_STORIES[0]) }, 0)
    return () => clearTimeout(id)
  }, [restart])

  const run = useCallback(async (step: NetStep, auto: boolean) => {
    setBusy(true); setError(null)
    try {
      const before = net
      setSaid(step.say)
      if (step.kind === "pay") {
        const d = await api.decide(step.payment, step.from, step.to, step.t)
        setLast({ d, p: step.payment, source: `${label(step.from)} → ${label(step.to)}` })
        const blocked = d.tier === "3"
        setFlight({ id: `f${Date.now()}`, kind: "pay", from: step.from, to: step.to, amount: step.payment.amount, bit: d.manipulation_bit, blocked })
        push(step.t, step.say, blocked ? "block" : d.manipulation_bit ? "bit" : "info",
          `Layer 1: tier ${d.tier} (risk ${d.risk_score}/100, ${d.decided_by})${blocked ? ", money never left" : d.tier === "0" ? ", goes through" : story.honest ? ", payer confirms, goes through" : ", the victim confirms (it really is them), money arrives"} · bit ${d.manipulation_bit}`)
      } else if (step.kind === "move") {
        const r = await api.outflow(step.from, step.amount, step.to, step.t)
        const traced = Boolean(r.hold_reason?.startsWith("follow"))
        setFlight({ id: `f${Date.now()}`, kind: "move", from: step.from, to: step.to, amount: step.amount, paused: r.transfer_paused, traced })
        push(step.t, step.say, r.transfer_paused ? (traced ? "trace" : "lock") : "info",
          r.transfer_paused
            ? `${traced ? `Held ₹${inr(r.held_amount)} traced from the stopped account` : `Paused: watched account passing ${Math.round(r.pass_through * 100)}% of its income straight on`}`
            : `Allowed${r.watched ? "" : ": account not on watch"}${r.pass_through ? ` (pass-through ${Math.round(r.pass_through * 100)}%)` : ""}`)
      } else if (step.kind === "notify") {
        setAlerts(true)
        push(step.t, step.say, "alert")
      } else if (step.kind === "kyc") {
        push(step.t, step.say, "info")
        setKyc({ account: step.account, label: label(step.account), auto })
      }
      const after = await api.network()
      await sleep(step.kind === "pay" || step.kind === "move" ? 950 : 50)
      setNet(after)
      // things the guard did as a result
      for (const a of after.accounts) {
        const was = before?.accounts.find((x) => x.id === a.id)
        if (a.watch_since !== null && (was?.watch_since ?? null) === null)
          push(a.watch_since, `${label(a.id)} goes ON WATCH: ${a.flagged_payers} different payers with a bit, score ${a.guard_score.toFixed(1)}, ${Math.round(a.flagged_share * 100)}% of its payers. Silent: the holder notices nothing.`, "watch")
        if (a.traced_to_hold > 0 && !(was?.traced_to_hold))
          push(after.now_minutes, `Follow the hop: ₹${inr(a.traced_to_hold)} that already left reached ${label(a.id)}. It is marked, and its next transfers are held up to that amount.`, "trace")
      }
      return step.kind
    } catch (e) {
      setError((e as Error).message)
      setPlaying(false)
      return null
    } finally {
      setBusy(false)
    }
  }, [net, label, push, story.honest])

  const next = useCallback(async (auto = false) => {
    if (busy || stepIdx >= story.steps.length) return
    const step = story.steps[stepIdx]
    setStepIdx((i) => i + 1)
    await run(step, auto)
  }, [busy, stepIdx, story, run])

  // autoplay
  useEffect(() => {
    if (!playing || busy || kyc) return
    if (stepIdx >= story.steps.length) {
      const id = setTimeout(() => setPlaying(false), 0)
      return () => clearTimeout(id)
    }
    const id = setTimeout(() => { next(true) }, 1500)
    return () => clearTimeout(id)
  }, [playing, busy, kyc, stepIdx, story, next])

  const done = stepIdx >= story.steps.length && !busy && !kyc
  const hubAcc = net?.accounts.find((a) => a.id === hub.id)
  const now = net?.now_minutes ?? 0

  const kycDone = useCallback(async (pass: boolean) => {
    if (!kyc) return
    try {
      await api.kyc(kyc.account, pass ? "pass" : "fail")
      push(now, pass ? `Video KYC passed: ${kyc.label}'s paused transfers are released and the account is cleared for the watch period.`
        : `Video KYC failed: ${kyc.label} stays locked, and the case goes to the cyber cell (1930) with the guard's evidence.`, pass ? "ok" : "lock")
      setNet(await api.network())
    } catch (e) {
      setError((e as Error).message)
    }
    setKyc(null)
  }, [kyc, now, push])

  // manual extras (mule story): new victims arrive live, the mule moves money
  const extraVictim = async () => {
    const s = EXTRA_SCAMS[extra % EXTRA_SCAMS.length]
    setExtra((x) => x + 1)
    await run({ kind: "pay", from: `extra${extra}`, to: hub.id, payment: s.payment, t: now + 8, scam: s.scam, say: `A new victim pays ₹${inr(s.payment.amount)} (${s.scam}).` }, false)
  }
  const muleMoves = async () => {
    const free = Math.max(0, (hubAcc?.received ?? 0) - (hubAcc?.sent ?? 0) - (hubAcc?.held ?? 0))
    const amount = Math.max(1000, Math.round((free * 0.9) / 100) * 100)
    await run({ kind: "move", from: hub.id, to: "hopC", amount, t: now + 6, say: `The mule tries to send ₹${inr(amount)} on.` }, false)
  }
  const scoreSingle = async () => {
    const s = APP_STORIES.find((x) => x.id === single)!
    try {
      const d = await api.decide(s.payment)
      setLast({ d, p: s.payment, source: `Single payment: ${s.name}` })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // KPIs
  const pays = net?.payments ?? []
  const blocked = pays.filter((p) => !p.delivered)
  const watchedEver = (net?.accounts ?? []).filter((a) => a.watch_since !== null).length
  const heldTotal = (net?.accounts ?? []).reduce((s, a) => s + a.held, 0)
  const honestDelayed = (net?.transfers ?? []).filter((t) => t.was_paused).reduce((s, t) => s + t.amount, 0)
  const escaped = (net?.transfers ?? []).filter((t) => !t.paused && story.nodes.find((n) => n.id === nodeIdFor(story, t.to))?.role === "cashout").reduce((s, t) => s + t.amount, 0)
  const victimsPaid = pays.filter((p) => p.delivered && p.to === hub.id && p.bit)
  const scamOf = (from: string) =>
    story.steps.find((s): s is Extract<NetStep, { kind: "pay" }> => s.kind === "pay" && s.from === from)?.scam ?? "a scam call"

  return (
    <div className="mx-auto grid max-w-[1600px] grid-cols-[230px_minmax(0,1fr)] gap-5 p-5 font-[Roboto_Variable,Roboto,sans-serif]">
      {/* ------------------------------------------------ sidebar */}
      <aside className="sticky top-[76px] grid h-[calc(100svh-96px)] content-start gap-4 overflow-y-auto rounded-3xl bg-[#0b1220] p-4 text-white">
        <div>
          <div className="text-[11px] tracking-[0.12em] text-[#8ab4f8] uppercase">Bank admin</div>
          <div className="text-[17px] font-medium">Fraud operations</div>
        </div>
        <nav className="grid gap-1 text-[13px]">
          {[["#net", "Live network", NetworkIcon], ["#inspect", "Decision inspector", CpuIcon], ["#results", "Policy results", LayersIcon], ["#how", "How it works", ScrollTextIcon]].map(([href, text, Icon]) => {
            const I = Icon as typeof EyeIcon
            return <a key={href as string} href={href as string} onClick={(e) => { e.preventDefault(); document.querySelector(href as string)?.scrollIntoView({ behavior: "smooth" }) }}
              className="flex items-center gap-2 rounded-xl px-3 py-2 text-white/80 hover:bg-white/10 hover:text-white"><I className="size-4" /> {text as string}</a>
          })}
        </nav>
        <div className="grid gap-1.5 rounded-2xl bg-white/5 p-3 text-[12px]">
          <div className="flex items-center gap-1.5 font-medium"><span className={`size-2 rounded-full ${info?.model_loaded ? "bg-[#34d399]" : "bg-[#fbbc04]"}`} /> {info?.model_loaded ? "Risk model live" : "Rules only"}</div>
          <div className="text-white/60">{info?.model_loaded ? `${info.model_version} · ${info.candidate}` : info?.model_error ?? "…"}</div>
          <div className="text-white/60">Rules always run as backup · floor {info?.rules_floor_from ?? 70} pts · time limit {info?.latency_budget_ms ?? "–"} ms</div>
        </div>
        <div className="grid gap-1.5 text-[11.5px] text-white/75">
          <div className="text-[11px] tracking-wide text-white/50 uppercase">Legend</div>
          {[["#8ab4f8", "Normal"], ["#fbbc04", "On watch (silent)"], ["#ff5c5c", "Transfer locked"], ["#c58af9", "Traced money held"], ["#34d399", "Cleared by video KYC"]].map(([c, t]) => (
            <div key={t} className="flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: c }} /> {t}</div>
          ))}
          <div className="flex items-center gap-2"><span className="grid size-4 place-items-center rounded-full bg-[#ff5c5c] text-[9px] font-bold">1</span> Payer sent a manipulation bit</div>
          <div className="flex items-center gap-2"><span className="w-5 border-t-2 border-dashed border-[#ff8a80]" /> Payment with a bit</div>
        </div>
        <div className="mt-auto text-[10.5px] leading-snug text-white/40">Research demo on synthetic data. Not connected to UPI, NPCI or any bank.</div>
      </aside>

      {/* ------------------------------------------------ main */}
      <main className="grid min-w-0 content-start gap-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[24px] font-normal text-[#202124]">Receiving-account guard</h1>
            <p className="text-[13px] text-[#5f6368]">Payer phones send one bit when a payment looks coached. The receiving bank pools the bits, so it can spot a mule before anyone complains.</p>
          </div>
          {error && <div className="rounded-xl bg-[#fce8e6] px-3 py-2 text-[12px] text-[#c5221f]">{error}</div>}
        </div>

        <div className="flex flex-wrap gap-2">
          {NET_STORIES.map((s) => (
            <button key={s.id} type="button" onClick={() => restart(s)} disabled={busy}
              className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-[13px] transition ${s.id === story.id ? "border-[#1a73e8] bg-[#e8f0fe] text-[#1967d2]" : "border-[#dadce0] bg-white text-[#3c4043] hover:bg-[#f8f9fa]"}`}>
              <span className={`size-2 rounded-full ${s.honest ? "bg-[#34a853]" : "bg-[#ea4335]"}`} /> {s.name}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-4 2xl:grid-cols-5">
          <Kpi icon={SmartphoneIcon} label="Payments checked" value={String(pays.length)} sub={`${pays.filter((p) => p.bit).length} carried a manipulation bit`} />
          <Kpi icon={BanIcon} label="Stopped at the payer" value={`₹${inr(blocked.reduce((s, p) => s + p.amount, 0))}`} sub={`${blocked.length} payment(s) blocked by layer 1`} tone="#d93025" />
          <Kpi icon={EyeIcon} label="Accounts put on watch" value={String(watchedEver)} sub="before any complaint" tone="#e37400" />
          <Kpi icon={LockIcon} label="Money locked by layer 2" value={`₹${inr(heldTotal)}`} sub="paused + traced, until KYC" tone="#8430ce" />
          <Kpi icon={WalletIcon} label={story.honest ? "Honest money delayed" : "Scam money cashed out"} value={`₹${inr(story.honest ? honestDelayed : escaped)}`} sub={story.honest ? "paused, then released by a ~15-min video KYC" : "what got away"} tone={story.honest ? "#188038" : "#5f6368"} />
        </div>

        {/* network + narration */}
        <div id="net" className="grid scroll-mt-20 items-start gap-5 2xl:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_360px]">
          <section className="flex min-w-0 flex-col overflow-hidden rounded-3xl bg-[#070b16] shadow-[0_10px_40px_-12px_rgb(26_115_232/0.45)]">
            <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-5 py-3 text-white">
              <NetworkIcon className="size-4 text-[#8ab4f8]" />
              <div className="text-[14px] font-medium">{story.name}</div>
              <span className="rounded-full bg-white/10 px-2.5 py-0.5 font-mono text-[11.5px] text-white/80">{minutesToClock(now)}</span>
              <span className="text-[11.5px] text-white/50">step {Math.min(stepIdx, story.steps.length)} / {story.steps.length}</span>
              <div className="ml-auto flex flex-wrap items-center gap-1.5">
                <button type="button" onClick={() => setPlaying(!playing)} disabled={done && !playing}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#1a73e8] px-4 py-1.5 text-[12.5px] font-medium hover:bg-[#1765cc] disabled:opacity-40">
                  {playing ? <><PauseIcon className="size-3.5" /> Pause</> : <><PlayIcon className="size-3.5" /> {stepIdx === 0 ? "Play story" : "Continue"}</>}
                </button>
                <button type="button" onClick={() => next(false)} disabled={busy || playing || stepIdx >= story.steps.length || Boolean(kyc)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] hover:bg-white/15 disabled:opacity-40"><SkipForwardIcon className="size-3.5" /> Next step</button>
                <button type="button" onClick={() => restart(story)} disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] hover:bg-white/15 disabled:opacity-40"><RotateCcwIcon className="size-3.5" /> Restart</button>
              </div>
            </div>
            <div className="relative aspect-[1000/560] w-full">
              <NetworkView story={story} net={net} flight={flight} focus={focus} onSelect={(id) => { if (story.nodes.find((n) => n.id === id && (n.role === "mule" || n.role === "shop" || n.role === "attacker"))) setFocus(id) }} />
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-white/10 px-5 py-3 text-[12.5px] text-white">
              <span className="text-white/50">Try it yourself:</span>
              {story.id === "mule" && <>
                <button type="button" onClick={extraVictim} disabled={busy || playing} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 hover:bg-white/15 disabled:opacity-40"><PlusIcon className="size-3.5" /> New victim pays</button>
                <button type="button" onClick={muleMoves} disabled={busy || playing} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 hover:bg-white/15 disabled:opacity-40"><SendIcon className="size-3.5" /> Mule moves money</button>
                <label className="ml-1 inline-flex items-center gap-1.5 text-white/70">Mule account is
                  <select value={muleType} onChange={(e) => setMuleType(e.target.value as KycProfile)} className="rounded-full bg-white/10 px-2 py-1 text-white outline-none [&>option]:text-black">
                    <option value="fake">a fake account</option>
                    <option value="rented">a rented real person</option>
                  </select>
                </label>
              </>}
              <button type="button" onClick={() => setKyc({ account: focus, label: label(focus), auto: false })} disabled={busy || playing}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 hover:bg-white/15 disabled:opacity-40"><VideoIcon className="size-3.5" /> Video KYC for {label(focus)}</button>
              <span className="ml-auto text-[11px] text-white/40">Click an account to inspect it</span>
            </div>
          </section>

          <div className="grid min-w-0 content-start gap-5">
            <Panel title="What's happening" icon={FastForwardIcon}>
              <AnimatePresence mode="wait">
                <motion.p key={said ?? story.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                  className="text-[14px] leading-relaxed text-[#202124]">
                  {done && stepIdx > 0 ? story.lesson : said ?? story.summary}
                </motion.p>
              </AnimatePresence>
              {done && stepIdx > 0 && <div className="mt-2 rounded-xl bg-[#e8f0fe] px-3 py-2 text-[12px] text-[#1967d2]">Story finished. Try the buttons under the network, or pick another story.</div>}
            </Panel>
            <Panel title="Event log" icon={ScrollTextIcon} className="max-h-[430px]">
              <div className="-mr-2 grid gap-2.5 overflow-y-auto pr-2">
                {log.length === 0 && <div className="text-[12.5px] text-[#5f6368]">Press Play story.</div>}
                <AnimatePresence initial={false}>
                  {log.map((l) => {
                    const T = TONE[l.tone]
                    return (
                      <motion.div key={l.id} layout initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} className="flex gap-2.5">
                        <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg" style={{ background: `${T.color}1a`, color: T.color }}><T.icon className="size-3.5" /></span>
                        <div className="min-w-0 text-[12.5px]">
                          <div className="font-mono text-[10.5px] text-[#9aa0a6]">{minutesToClock(l.t)}</div>
                          <div className="text-[#202124]">{l.text}</div>
                          {l.detail && <div className="text-[11.5px]" style={{ color: T.color }}>{l.detail}</div>}
                        </div>
                      </motion.div>
                    )
                  })}
                </AnimatePresence>
              </div>
            </Panel>
          </div>
        </div>

        {/* inspector, guard, alerts */}
        <div id="inspect" className="grid scroll-mt-20 gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <div className="grid content-start gap-3">
            <Inspector d={last?.d ?? null} p={last?.p ?? null} info={info} source={last?.source ?? null} />
            <div className="flex flex-wrap items-center gap-2 rounded-3xl border border-[#e3e6eb] bg-white px-4 py-3 text-[12.5px]">
              <span className="text-[#5f6368]">Score one payment:</span>
              <select value={single} onChange={(e) => setSingle(e.target.value)} className="h-9 rounded-full border border-[#dadce0] bg-white px-3 text-[12.5px]">
                {APP_STORIES.map((s) => <option key={s.id} value={s.id}>{s.honest ? "✓" : "✗"} {s.name}</option>)}
              </select>
              <button type="button" onClick={scoreSingle} className="h-9 rounded-full bg-[#1a73e8] px-4 font-medium text-white">Score</button>
            </div>
          </div>
          <GuardMeter net={net} account={focus} label={label(focus)} />
          <Panel title="Victim alerts" icon={BellRingIcon}>
            {story.honest ? (
              <div className="text-[12.5px] text-[#5f6368]">No scam here, so nobody is alerted. If an honest account is paused, only its owner is asked for a quick video KYC.</div>
            ) : !alerts ? (
              <div className="text-[12.5px] text-[#5f6368]">When the mule's transfer is locked, everyone who paid it with a bit gets an alert and a ready-filled complaint.</div>
            ) : (
              <div className="grid max-h-[520px] gap-3 overflow-y-auto">
                {victimsPaid.map((p) => (
                  <details key={p.id} className="group rounded-2xl border border-[#dadce0] p-3">
                    <summary className="cursor-pointer list-none text-[12.5px]">
                      <div className="flex items-center gap-2"><BellRingIcon className="size-3.5 text-[#1a73e8]" /> <b>{label(p.from)}</b> <span className="ml-auto text-[#5f6368]">₹{inr(p.amount)}</span></div>
                      <div className="mt-1 text-[12px] text-[#3c4043]">"The account you paid at {minutesToClock(p.ts_minutes).split(" · ")[1]} was flagged: several people paid it under scam-like conditions, and the money it tried to move on is on hold. If someone pressured you, report it now."</div>
                    </summary>
                    <div className="mt-2">
                      <ReportBox info={{ account: "rentedacc@upi", amount: p.amount, when: minutesToClock(p.ts_minutes), flagged: true,
                        how: `I was pressured into paying (${scamOf(p.from)}). I now believe it was a scam.` }} />
                    </div>
                  </details>
                ))}
                <div className="text-[11px] text-[#9aa0a6]">Demo only: nothing is filed automatically. The victim reviews and files it.</div>
              </div>
            )}
          </Panel>
        </div>

        <div id="results" className="scroll-mt-20"><ResultsPanel /></div>

        <section id="how" className="grid scroll-mt-20 gap-4 rounded-3xl border border-[#e3e6eb] bg-white p-5 xl:grid-cols-4">
          {[
            ["1 · Layer 1 at the payer", "The risk model scores each payment in milliseconds. The rule engine always runs too, takes over if the model is missing, slow or sees odd input, and has a floor. Result: approve, fingerprint, hold or block, with reasons and advice."],
            ["2 · The manipulation bit", "If the phone shows coaching signs (on a call, screen sharing, a link, a QR to someone new, a collect request) AND the risk passes the tier-1 cut-off, one bit travels with the payment. No call logs or app lists leave the phone."],
            ["3 · Layer 2 at the receiver", `The receiving bank pools bits from different payers (each worth up to 1, fading over ${net?.settings.half_life_hours ?? 24} h). ${net?.settings.payers ?? 3}+ payers, score ${net?.settings.score ?? 2}+, and ${Math.round((net?.settings.share ?? 0.3) * 100)}%+ of its payers → silent watch. Money rushing straight out is paused. Earlier hops are traced.`],
            ["4 · Release or report", "A short video KYC releases honest people (about 15 min). Fake mule accounts fail and the case goes to 1930 with evidence. Victims get an alert with a ready-filled complaint."],
          ].map(([t, d]) => (
            <div key={t} className="grid content-start gap-1.5">
              <div className="text-[14px] font-medium text-[#1a73e8]">{t}</div>
              <div className="text-[12.5px] leading-relaxed text-[#3c4043]">{d}</div>
            </div>
          ))}
        </section>
        <div className="flex items-center gap-2 pb-4 text-[11px] text-[#9aa0a6]">
          <span className="size-2 rounded-full" style={{ background: TIER_COLOR["0"] }} /> All decisions come from the live decision service. Synthetic research demo.
        </div>
      </main>

      {kyc && (
        <KycModal account={kyc.account} label={kyc.label} auto={kyc.auto}
          profile={story.kycProfile === "fake" ? muleType : story.kycProfile}
          onDone={kycDone} onClose={() => { if (!kyc.auto) setKyc(null) }} />
      )}
    </div>
  )
}
