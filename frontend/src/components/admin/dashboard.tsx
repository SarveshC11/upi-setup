import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion } from "motion/react"
import {
  ActivityIcon, BanIcon, BellRingIcon, CpuIcon, EyeIcon, FastForwardIcon, LayersIcon, LockIcon, NetworkIcon,
  ChevronLeftIcon, ChevronRightIcon, ClapperboardIcon, PauseIcon, PlayIcon, PlusIcon, RotateCcwIcon, ScrollTextIcon,
  SendIcon, ShieldCheckIcon, SmartphoneIcon, SquareIcon, VideoIcon, WalletIcon,
} from "lucide-react"

import { KycModal, type KycProfile } from "@/components/admin/kyc-modal"
import { nodeIdFor, NetworkView, type Flight } from "@/components/admin/network-view"
import { GuardMeter, Inspector, Panel, TIER_COLOR } from "@/components/admin/panels"
import { ResultsPanel } from "@/components/admin/results-panel"
import { AlertPins, VictimAlertModal, type AlertState, type Pin, type Victim } from "@/components/admin/victim-alerts"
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

// Slides mode (Next / Back) animates at SLIDE_PACE. The full run plays every step by itself.
// pace: animation slow-down (1 = original); dwell: pause after each step so it can be explained;
// alert: how long each victim's phone is shown in the alert pop-up.
const SLIDE_PACE = 1.6
const SPEEDS = {
  slow: { label: "Slow", pace: 2.2, dwell: 6500, alert: 3500 },
  medium: { label: "Medium", pace: 1.6, dwell: 4000, alert: 2500 },
} as const
type Speed = keyof typeof SPEEDS
type AutoState = "off" | "running" | "paused"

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

type Action =
  | { kind: "step"; step: NetStep; fromStory: boolean }
  | { kind: "kyc"; account: string; pass: boolean }

const labelIn = (s: NetStory, id: string | null | undefined) => {
  const n = s.nodes.find((x) => x.id === nodeIdFor(s, id))
  return n ? (n.role === "crowd" ? "a new victim" : n.label) : (id ?? "?")
}

export function Dashboard() {
  const [story, setStory] = useState<NetStory>(NET_STORIES[0])
  const [history, setHistory] = useState<Action[]>([])   // everything shown so far, in order (the "slides")
  const [busy, setBusy] = useState(false)
  const [rewinding, setRewinding] = useState(false)
  const [net, setNet] = useState<NetworkState | null>(null)
  const [flight, setFlight] = useState<Flight | null>(null)
  const [log, setLog] = useState<LogItem[]>([])
  const [said, setSaid] = useState<string | null>(null)
  const [last, setLast] = useState<{ d: DecisionV3; p: PaymentV3; source: string } | null>(null)
  const [alerts, setAlerts] = useState(false)
  const [alertOpen, setAlertOpen] = useState<{ start: string | null } | null>(null)
  const [kyc, setKyc] = useState<{ account: string; label: string; auto: boolean } | null>(null)
  const [muleType, setMuleType] = useState<KycProfile>("fake")
  const [info, setInfo] = useState<EngineInfo | null>(null)
  const [focus, setFocus] = useState("mule")
  const [single, setSingle] = useState(APP_STORIES[4].id)
  const [error, setError] = useState<string | null>(null)
  const [auto, setAuto] = useState<AutoState>("off")
  const [speed, setSpeed] = useState<Speed>("slow")
  const logId = useRef(0)
  const pace = auto === "off" ? SLIDE_PACE : SPEEDS[speed].pace
  const paceRef = useRef(pace)
  useEffect(() => { paceRef.current = pace }, [pace])

  const stepIdx = history.filter((a) => a.kind === "step" && a.fromStory).length
  const extra = history.filter((a) => a.kind === "step" && !a.fromStory && a.step.kind === "pay").length
  const hub = useMemo(() => story.nodes.find((n) => n.role === "mule" || n.role === "shop")!, [story])
  const label = useCallback((id: string | null | undefined) => labelIn(story, id), [story])
  const push = useCallback((t: number, text: string, tone: Tone, detail?: string) => {
    setLog((l) => [{ id: ++logId.current, t, text, tone, detail }, ...l].slice(0, 80))
  }, [])

  // Run one step against the live decision service. `silent` = rebuilding after Back: no animation, no pop-ups.
  const exec = useCallback(async (s: NetStory, step: NetStep, before: NetworkState | null, silent: boolean, fromStory: boolean): Promise<NetworkState> => {
    const L = (id: string | null | undefined) => labelIn(s, id)
    setSaid(step.say)
    if (step.kind === "pay") {
      const d = await api.decide(step.payment, step.from, step.to, step.t)
      setLast({ d, p: step.payment, source: `${L(step.from)} → ${L(step.to)}` })
      const blocked = d.tier === "3"
      if (!silent) setFlight({ id: `f${Date.now()}`, kind: "pay", from: step.from, to: step.to, amount: step.payment.amount, bit: d.manipulation_bit, blocked })
      push(step.t, step.say, blocked ? "block" : d.manipulation_bit ? "bit" : "info",
        `Layer 1: tier ${d.tier} (risk ${d.risk_score}/100, ${d.decided_by})${blocked ? ", money never left" : d.tier === "0" ? ", goes through" : s.honest ? ", payer confirms, goes through" : ", the victim confirms (it really is them), money arrives"} · bit ${d.manipulation_bit}`)
    } else if (step.kind === "move") {
      const r = await api.outflow(step.from, step.amount, step.to, step.t)
      const traced = Boolean(r.hold_reason?.startsWith("follow"))
      if (!silent) setFlight({ id: `f${Date.now()}`, kind: "move", from: step.from, to: step.to, amount: step.amount, paused: r.transfer_paused, traced })
      push(step.t, step.say, r.transfer_paused ? (traced ? "trace" : "lock") : "info",
        r.transfer_paused
          ? `${traced ? `Held ₹${inr(r.held_amount)} traced from the stopped account` : `Paused: watched account passing ${Math.round(r.pass_through * 100)}% of its income straight on`}`
          : `Allowed${r.watched ? "" : ": account not on watch"}${r.pass_through ? ` (pass-through ${Math.round(r.pass_through * 100)}%)` : ""}`)
    } else if (step.kind === "notify") {
      setAlerts(true)
      push(step.t, step.say, "alert")
      if (!silent) setAlertOpen({ start: null })
    } else if (step.kind === "kyc") {
      push(step.t, step.say, "info")
      if (!silent) setKyc({ account: step.account, label: L(step.account), auto: fromStory })
    }
    const after = await api.network()
    if (!silent) await sleep(step.kind === "pay" || step.kind === "move" ? 1000 * paceRef.current : 50)
    setNet(after)
    // things the guard did as a result
    for (const a of after.accounts) {
      const was = before?.accounts.find((x) => x.id === a.id)
      if (a.watch_since !== null && (was?.watch_since ?? null) === null)
        push(a.watch_since, `${L(a.id)} goes ON WATCH: ${a.flagged_payers} different payers with a bit, score ${a.guard_score.toFixed(1)}, ${Math.round(a.flagged_share * 100)}% of its payers. Silent: the holder notices nothing.`, "watch")
      if (a.traced_to_hold > 0 && !(was?.traced_to_hold))
        push(after.now_minutes, `Follow the hop: ₹${inr(a.traced_to_hold)} that already left reached ${L(a.id)}. It is marked, and its next transfers are held up to that amount.`, "trace")
    }
    return after
  }, [push])

  const kycLog = useCallback((t: number, who: string, pass: boolean) => {
    push(t, pass ? `Video KYC passed: ${who}'s paused transfers are released and the account is cleared for the watch period.`
      : `Video KYC failed: ${who} stays locked, and the case goes to the cyber cell (1930) with the guard's evidence.`, pass ? "ok" : "lock")
  }, [push])

  // Rebuild the network from scratch up to a list of actions (used by Restart, Back and story switches).
  // animateLast: replay the last step's animation, so Back lands on that slide as if it just happened.
  const rebuild = useCallback(async (s: NetStory, actions: Action[], animateLast = false) => {
    setBusy(true); setError(null); setRewinding(actions.length > 0)
    try {
      await api.resetGuard()
      setStory(s); setFlight(null); setLog([]); setSaid(null); setAlerts(false); setAlertOpen(null); setKyc(null); setLast(null)
      let cur = await api.network()
      setNet(cur)
      for (const [i, a] of actions.entries()) {
        if (a.kind === "step") {
          const show = animateLast && i === actions.length - 1 && a.step.kind !== "kyc"
          if (show) setRewinding(false)
          cur = await exec(s, a.step, cur, !show, a.fromStory)
        } else {
          await api.kyc(a.account, a.pass ? "pass" : "fail")
          kycLog(cur.now_minutes, labelIn(s, a.account), a.pass)
          cur = await api.network()
          setNet(cur)
        }
      }
      setHistory(actions)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false); setRewinding(false)
    }
  }, [exec, kycLog])

  const restart = useCallback(async (s: NetStory) => {
    setFocus(s.nodes.find((n) => n.role === "mule" || n.role === "shop")!.id)
    await rebuild(s, [])
  }, [rebuild])

  useEffect(() => {
    api.v3Info().then(setInfo).catch(() => setInfo(null))
    const id = setTimeout(() => { restart(NET_STORIES[0]) }, 0)
    return () => clearTimeout(id)
  }, [restart])

  const doStep = useCallback(async (step: NetStep, fromStory: boolean) => {
    setBusy(true); setError(null)
    setHistory((h) => [...h, { kind: "step", step, fromStory }])
    try {
      await exec(story, step, net, false, fromStory)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }, [exec, story, net])

  const blocked_ui = busy || Boolean(kyc) || Boolean(alertOpen)
  const next = useCallback(async () => {
    if (blocked_ui || stepIdx >= story.steps.length) return
    await doStep(story.steps[stepIdx], true)
  }, [blocked_ui, stepIdx, story, doStep])

  const back = useCallback(async () => {
    if (blocked_ui || history.length === 0) return
    const h = [...history]
    const lastA = h.pop()!
    // a KYC result belongs to the story's KYC step: step back over both
    if (lastA.kind === "kyc") {
      const prev = h.at(-1)
      if (prev?.kind === "step" && prev.step.kind === "kyc" && prev.fromStory) h.pop()
    }
    await rebuild(story, h, true)
  }, [blocked_ui, history, story, rebuild])

  // jump back to story step n (1-based) by clicking its dot
  const goTo = useCallback(async (n: number) => {
    if (blocked_ui || n >= stepIdx) return
    let seen = 0, cut = 0
    for (const [i, a] of history.entries()) {
      if (a.kind === "step" && a.fromStory) seen += 1
      if (seen === n) {
        cut = i + 1
        const nxt = history[i + 1]
        if (a.kind === "step" && a.step.kind === "kyc" && nxt?.kind === "kyc") cut = i + 2
        break
      }
    }
    await rebuild(story, history.slice(0, n === 0 ? 0 : cut), true)
  }, [blocked_ui, stepIdx, history, story, rebuild])

  // keyboard / presentation clicker: → next, ← back
  const keys = useRef({ next, back })
  useEffect(() => { keys.current = { next, back } }, [next, back])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return
      if (e.key === "ArrowRight") { e.preventDefault(); keys.current.next() }
      else if (e.key === "ArrowLeft") { e.preventDefault(); keys.current.back() }
      else if (e.key === " ") { e.preventDefault(); setAuto((a) => (a === "running" ? "paused" : a === "paused" ? "running" : a)) }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  // ---- the full run: every step plays by itself, with a pause after each one
  const nextRef = useRef(next)
  useEffect(() => { nextRef.current = next }, [next])
  useEffect(() => {
    if (auto !== "running" || blocked_ui) return
    const finished = stepIdx >= story.steps.length
    const id = setTimeout(() => {
      if (finished) setAuto("off")
      else nextRef.current()
    }, finished ? 0 : stepIdx === 0 ? 900 : SPEEDS[speed].dwell)
    return () => clearTimeout(id)
  }, [auto, blocked_ui, stepIdx, story, speed])

  const playFull = async () => {
    setAuto("off")
    await restart(story)
    setAuto("running")
  }
  const stopFull = () => setAuto("off")
  const pickStory = async (s: NetStory) => { setAuto("off"); await restart(s) }

  const done = stepIdx >= story.steps.length && !busy && !kyc
  const hubAcc = net?.accounts.find((a) => a.id === hub.id)
  const now = net?.now_minutes ?? 0

  const kycDone = useCallback(async (pass: boolean) => {
    if (!kyc) return
    try {
      await api.kyc(kyc.account, pass ? "pass" : "fail")
      kycLog(now, kyc.label, pass)
      setHistory((h) => [...h, { kind: "kyc", account: kyc.account, pass }])
      setNet(await api.network())
    } catch (e) {
      setError((e as Error).message)
    }
    setKyc(null)
  }, [kyc, now, kycLog])

  // manual extras (mule story): new victims arrive live, the mule moves money
  const extraVictim = async () => {
    const s = EXTRA_SCAMS[extra % EXTRA_SCAMS.length]
    await doStep({ kind: "pay", from: `extra${extra}`, to: hub.id, payment: s.payment, t: now + 8, scam: s.scam, say: `A new victim pays ₹${inr(s.payment.amount)} (${s.scam}).` }, false)
  }
  const muleMoves = async () => {
    const free = Math.max(0, (hubAcc?.received ?? 0) - (hubAcc?.sent ?? 0) - (hubAcc?.held ?? 0))
    const amount = Math.max(1000, Math.round((free * 0.9) / 100) * 100)
    await doStep({ kind: "move", from: hub.id, to: "hopC", amount, t: now + 6, say: `The mule tries to send ₹${inr(amount)} on.` }, false)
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
  const scamOf = (from: string) => {
    const all = [...story.steps, ...history.flatMap((a) => (a.kind === "step" ? [a.step] : []))]
    return all.find((s): s is Extract<NetStep, { kind: "pay" }> => s.kind === "pay" && s.from === from)?.scam ?? "a scam call"
  }
  const nameOf = (from: string) => {
    const n = story.nodes.find((x) => x.id === nodeIdFor(story, from))
    if (n?.role === "crowd") return `New victim ${Number(from.replace(/\D/g, "")) + 1}`
    return n?.label ?? from
  }
  const victims: Victim[] = victimsPaid.map((p) => ({
    id: String(p.id), node: nodeIdFor(story, p.from), name: nameOf(p.from), amount: p.amount,
    time: minutesToClock(p.ts_minutes).split(" · ")[1], when: minutesToClock(p.ts_minutes), scam: scamOf(p.from), account: hub.label,
    alertAt: minutesToClock(now).split(" · ")[1],
  }))
  const alertState: AlertState = hubAcc?.status === "kyc_failed" ? "locked" : hubAcc?.status === "kyc_cleared" ? "cleared" : "flagged"
  const pins: Pin[] = []
  if (alerts) for (const v of victims) {
    const n = story.nodes.find((x) => x.id === v.node)
    if (!n) continue
    const pin = pins.find((x) => x.node === n.id)
    if (pin) pin.victims.push(v)
    else pins.push({ node: n.id, x: n.x, y: n.y, victims: [v] })
  }
  const running = auto !== "off"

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
            <button key={s.id} type="button" onClick={() => pickStory(s)} disabled={busy}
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
                {running ? (
                  <>
                    <span className="mr-1 inline-flex items-center gap-1.5 rounded-full bg-[#d93025]/20 px-2.5 py-1 text-[11.5px] text-[#ff8a80]">
                      <ClapperboardIcon className="size-3.5" /> Full run · {SPEEDS[speed].label}
                    </span>
                    <button type="button" onClick={() => setAuto(auto === "running" ? "paused" : "running")}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#1a73e8] px-4 py-1.5 text-[12.5px] font-medium hover:bg-[#1765cc]">
                      {auto === "running" ? <><PauseIcon className="size-3.5" /> Pause</> : <><PlayIcon className="size-3.5" /> Resume</>}
                    </button>
                    <button type="button" onClick={stopFull}
                      className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] hover:bg-white/15"><SquareIcon className="size-3" /> Stop</button>
                  </>
                ) : (
                  <>
                    <button type="button" onClick={back} disabled={blocked_ui || history.length === 0}
                      className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3.5 py-1.5 text-[12.5px] hover:bg-white/15 disabled:opacity-40"><ChevronLeftIcon className="size-4" /> Back</button>
                    <button type="button" onClick={next} disabled={blocked_ui || stepIdx >= story.steps.length}
                      className="inline-flex items-center gap-1 rounded-full bg-[#1a73e8] px-4 py-1.5 text-[12.5px] font-medium hover:bg-[#1765cc] disabled:opacity-40">{stepIdx === 0 ? "Start" : "Next"} <ChevronRightIcon className="size-4" /></button>
                    <button type="button" onClick={() => restart(story)} disabled={busy}
                      className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] hover:bg-white/15 disabled:opacity-40"><RotateCcwIcon className="size-3.5" /> Restart</button>
                    <span className="mx-1 h-5 w-px bg-white/15" />
                    <select value={speed} onChange={(e) => setSpeed(e.target.value as Speed)} aria-label="Full run speed"
                      className="rounded-full bg-white/10 px-2 py-1.5 text-[12px] text-white outline-none [&>option]:text-black">
                      {(Object.keys(SPEEDS) as Speed[]).map((k) => <option key={k} value={k}>{SPEEDS[k].label}</option>)}
                    </select>
                    <button type="button" onClick={playFull} disabled={busy}
                      className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[12.5px] hover:bg-white/15 disabled:opacity-40"><ClapperboardIcon className="size-3.5" /> Play full run</button>
                  </>
                )}
              </div>
            </div>
            <div className="relative aspect-[1000/560] w-full">
              <NetworkView story={story} net={net} flight={flight} focus={focus} pace={pace} onSelect={(id) => { if (story.nodes.find((n) => n.id === id && (n.role === "mule" || n.role === "shop" || n.role === "attacker"))) setFocus(id) }} />
              <AlertPins pins={pins} state={alertState} onOpen={(id) => { if (!busy && !kyc) setAlertOpen({ start: id }) }} />
              {rewinding && (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-white/10 px-3 py-1 text-[11.5px] text-white/80 backdrop-blur">Going back…</div>
              )}
            </div>
            {/* the slides: one dot per story step; click an earlier one to go back to it */}
            <div className="flex items-center gap-3 border-t border-white/10 px-5 py-2.5 text-white">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                {story.steps.map((st, i) => {
                  const doneStep = i < stepIdx, current = i === stepIdx - 1
                  const tone = st.kind === "pay" ? "#8ab4f8" : st.kind === "move" ? "#ffb74d" : st.kind === "kyc" ? "#34d399" : "#c58af9"
                  return (
                    <button key={i} type="button" onClick={() => goTo(i + 1)} disabled={!doneStep || current || blocked_ui || running}
                      title={`${i + 1}. ${st.say}`} aria-label={`Step ${i + 1}`}
                      className={`h-2 rounded-full transition-all ${current ? "w-7" : "w-2.5"} ${doneStep && !current && !running ? "cursor-pointer hover:opacity-100" : ""}`}
                      style={{ background: doneStep ? tone : "rgb(255 255 255 / 0.15)", opacity: doneStep ? (current ? 1 : 0.6) : 1 }} />
                  )
                })}
              </div>
              <span className="shrink-0 text-[11px] text-white/45">{running ? "Space = pause" : "← → keys work too"}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-white/10 px-5 py-3 text-[12.5px] text-white">
              <span className="text-white/50">Try it yourself:</span>
              {story.id === "mule" && <>
                <button type="button" onClick={extraVictim} disabled={blocked_ui || running} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 hover:bg-white/15 disabled:opacity-40"><PlusIcon className="size-3.5" /> New victim pays</button>
                <button type="button" onClick={muleMoves} disabled={blocked_ui || running} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 hover:bg-white/15 disabled:opacity-40"><SendIcon className="size-3.5" /> Mule moves money</button>
                <label className="ml-1 inline-flex items-center gap-1.5 text-white/70">Mule account is
                  <select value={muleType} onChange={(e) => setMuleType(e.target.value as KycProfile)} className="rounded-full bg-white/10 px-2 py-1 text-white outline-none [&>option]:text-black">
                    <option value="fake">a fake account</option>
                    <option value="rented">a rented real person</option>
                  </select>
                </label>
              </>}
              <button type="button" onClick={() => setKyc({ account: focus, label: label(focus), auto: false })} disabled={blocked_ui || running}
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
              {done && stepIdx > 0 && !running && (
                <div className="mt-2 grid gap-2 rounded-xl bg-[#e8f0fe] px-3 py-2.5 text-[12px] text-[#1967d2]">
                  <div>Story finished. Now show it as one continuous run, or try the buttons under the network.</div>
                  <button type="button" onClick={playFull} className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#1a73e8] px-3.5 py-1.5 font-medium text-white">
                    <ClapperboardIcon className="size-3.5" /> Play full run ({SPEEDS[speed].label.toLowerCase()})
                  </button>
                </div>
              )}
            </Panel>
            <Panel title="Event log" icon={ScrollTextIcon} className="max-h-[430px]">
              <div className="-mr-2 grid gap-2.5 overflow-y-auto pr-2">
                {log.length === 0 && <div className="text-[12.5px] text-[#5f6368]">Press Start, then Next for each step.</div>}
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
              <div className="grid gap-2">
                <div className="text-[12px] text-[#5f6368]">{victims.length} people alerted. Click one to see their phone and the complaint the app fills in for them.</div>
                {victims.map((v) => (
                  <button key={v.id} type="button" onClick={() => setAlertOpen({ start: v.id })}
                    className="flex items-center gap-2.5 rounded-2xl border border-[#e3e6eb] px-3 py-2.5 text-left text-[12.5px] text-[#202124] transition hover:border-[#1a73e8] hover:bg-[#f4f8fe]">
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#e8f0fe] text-[#1a73e8]"><BellRingIcon className="size-3.5" /></span>
                    <span className="min-w-0">
                      <span className="block font-medium text-[#202124]">{v.name}</span>
                      <span className="block truncate text-[11px] text-[#5f6368]">{v.scam} · paid at {v.time}</span>
                    </span>
                    <span className="ml-auto shrink-0 text-[#3c4043] tabular">₹{inr(v.amount)}</span>
                  </button>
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
        <KycModal account={kyc.account} label={kyc.label} auto={kyc.auto} autoStart={running && kyc.auto} pace={pace}
          profile={story.kycProfile === "fake" ? muleType : story.kycProfile}
          onDone={kycDone} onClose={() => { if (!kyc.auto) setKyc(null) }} />
      )}
      {alertOpen && victims.length > 0 && (
        <VictimAlertModal key={`${alertOpen.start ?? "all"}-${running}`} victims={victims} state={alertState} start={alertOpen.start}
          autoPlayMs={running ? SPEEDS[speed].alert : undefined} onClose={() => setAlertOpen(null)} />
      )}
    </div>
  )
}
