import { useEffect, useState } from "react"
import { AnimatePresence, motion } from "motion/react"
import { BellRingIcon, ClipboardCopyIcon, ExternalLinkIcon, FileTextIcon, PhoneCallIcon, ShieldAlertIcon, XIcon } from "lucide-react"

import { complaintText } from "@/components/report-box"
import { inr } from "@/lib/domain"

export interface Victim {
  id: string          // payment id
  node: string | null // node on the network drawing
  name: string
  amount: number
  time: string        // "10:36"
  when: string        // full date-time text for the complaint
  scam: string
  account: string     // the account they paid
  alertAt?: string    // "11:50": when the alert reaches the phone
}

// locked = the mule failed video KYC; cleared = the holder passed it (a rented real person can)
export type AlertState = "flagged" | "locked" | "cleared"

export function alertText(v: Victim, state: AlertState): string {
  if (state === "locked")
    return `The account you paid at ${v.time} (${v.account}) failed the bank's identity check and is now locked. Several people paid it under scam-like conditions, and the money it tried to move on is on hold. If someone pressured you, report it now.`
  if (state === "cleared")
    return `The account you paid at ${v.time} (${v.account}) was flagged: several people paid it under scam-like conditions. If someone pressured you, report it now so the police can act on it.`
  return `The account you paid at ${v.time} (${v.account}) was flagged: several people paid it under scam-like conditions, and the money it tried to move on is on hold. If someone pressured you, report it now.`
}

const bankNotice = (v: Victim, state: AlertState) =>
  state === "locked"
    ? `The receiving account ${v.account} failed video KYC and is locked. It was flagged after several people paid it under scam-like conditions, and its onward transfer is on hold.`
    : state === "cleared"
      ? `The receiving account ${v.account} was flagged after several people paid it under scam-like conditions. Its holder passed video KYC, so the case needs the victims' complaints.`
      : `The receiving account ${v.account} was flagged after several people paid it under scam-like conditions, and its onward transfer is on hold.`

const howText = (v: Victim) => `I was pressured into paying (${v.scam}). I now believe it was a scam.`

// ------------------------------------------------------------------ the phone notification
function PhoneNotice({ v, state, onReport }: { v: Victim; state: AlertState; onReport: () => void }) {
  return (
    <div className="mx-auto w-[260px] rounded-[38px] border-[9px] border-[#1f2430] bg-[#1f2430] shadow-xl">
      <div className="relative h-[470px] overflow-hidden rounded-[30px] bg-[linear-gradient(160deg,#1a3a6b,#0b1a33_60%,#091224)] px-3 pt-3">
        <div className="mx-auto mb-5 h-5 w-24 rounded-full bg-black/70" />
        <div className="text-center text-[44px] leading-none font-light text-white tabular">{v.alertAt ?? v.time}</div>
        <div className="mb-5 text-center text-[12px] text-white/70">Bank alert</div>
        <motion.div key={v.id} initial={{ y: -40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ type: "spring", stiffness: 220, damping: 20 }}
          className="rounded-2xl bg-white/90 p-3 text-[#202124] shadow-lg backdrop-blur">
          <div className="mb-1 flex items-center gap-1.5 text-[10.5px] text-[#5f6368]">
            <span className="grid size-4 place-items-center rounded bg-[#1a73e8] text-white"><ShieldAlertIcon className="size-3" /></span>
            SafePay · now
          </div>
          <div className="text-[12.5px] font-medium">Your ₹{inr(v.amount)} payment may have gone to a scam account</div>
          <div className="mt-1 text-[11.5px] leading-snug text-[#3c4043]">{alertText(v, state)}</div>
          <div className="mt-2.5 grid grid-cols-2 gap-1.5">
            <button type="button" onClick={onReport} className="h-8 rounded-full bg-[#1a73e8] text-[11.5px] font-medium text-white">Report now</button>
            <button type="button" className="h-8 rounded-full bg-[#f1f3f4] text-[11.5px] text-[#3c4043]">It wasn't a scam</button>
          </div>
        </motion.div>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ the complaint the app fills in
function Field({ label, value, multi, empty }: { label: string; value: string; multi?: boolean; empty?: boolean }) {
  const cls = `w-full rounded-xl border px-3 py-2 text-[12.5px] outline-none ${empty ? "border-dashed border-[#dadce0] bg-white text-[#9aa0a6]" : "border-[#c6dafc] bg-[#f4f8fe] text-[#202124]"}`
  return (
    <label className="grid gap-1">
      <span className="flex items-center gap-1.5 text-[11px] text-[#5f6368]">
        {label}
        {!empty && <span className="rounded-full bg-[#e6f4ea] px-1.5 text-[9.5px] font-medium text-[#188038]">filled by app</span>}
      </span>
      {multi ? <textarea defaultValue={value} rows={3} className={`${cls} resize-none`} key={value} />
        : <input defaultValue={value} className={cls} key={value} placeholder={empty ? value : undefined} />}
    </label>
  )
}

function ComplaintForm({ v, state, highlight }: { v: Victim; state: AlertState; highlight: boolean }) {
  const [copied, setCopied] = useState(false)
  const info = { account: v.account, amount: v.amount, when: v.when, how: howText(v), flagged: true }
  const notice = bankNotice(v, state)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(complaintText(info).replace(/^Bank notice:.*$/m, `Bank notice: ${notice}`))
      setCopied(true)
    } catch { setCopied(false) }
  }
  return (
    <motion.div key={v.id} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }}
      className={`grid content-start gap-2.5 rounded-2xl border p-4 transition ${highlight ? "border-[#1a73e8] ring-4 ring-[#1a73e8]/15" : "border-[#e3e6eb]"}`}>
      <div className="flex items-center gap-2 text-[14px] font-medium text-[#202124]"><FileTextIcon className="size-4 text-[#1a73e8]" /> Cyber crime complaint (1930)</div>
      <div className="text-[11.5px] text-[#5f6368]">The app fills this in for {v.name} from the payment and the bank's notice. {v.name} checks it, adds the missing details and files it.</div>
      <div className="grid grid-cols-2 gap-2.5">
        <Field label="Category" value="Online financial fraud (UPI)" />
        <Field label="Amount lost" value={`₹${inr(v.amount)}`} />
        <Field label="Paid to (UPI ID)" value={v.account} />
        <Field label="Date and time" value={v.when} />
      </div>
      <Field label="What happened" value={howText(v)} multi />
      <Field label="Bank notice" value={notice} multi />
      <div className="grid grid-cols-3 gap-2.5">
        <Field label="Your name" value="victim adds" empty />
        <Field label="UTR / transaction ID" value="from payment history" empty />
        <Field label="Caller's number" value="victim adds" empty />
      </div>
      <div className="flex flex-wrap gap-1.5 pt-1 text-[12px]">
        <button type="button" onClick={copy} className="inline-flex items-center gap-1 rounded-full bg-[#1a73e8] px-3.5 py-2 font-medium text-white"><ClipboardCopyIcon className="size-3.5" /> {copied ? "Copied" : "Copy complaint"}</button>
        <a href="https://cybercrime.gov.in" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] px-3.5 py-2 font-medium text-[#1a73e8]"><ExternalLinkIcon className="size-3.5" /> cybercrime.gov.in</a>
        <a href="tel:1930" className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] px-3.5 py-2 font-medium text-[#1a73e8]"><PhoneCallIcon className="size-3.5" /> Call 1930</a>
      </div>
      <div className="text-[11px] text-[#9aa0a6]">Demo only: nothing is filed automatically.</div>
    </motion.div>
  )
}

// ------------------------------------------------------------------ the pop-up
export function VictimAlertModal({ victims, state, start, autoPlayMs, onClose }: {
  victims: Victim[]
  state: AlertState
  start: string | null
  autoPlayMs?: number   // full-run playback: show each victim for this long, then close by itself
  onClose: () => void
}) {
  const [sel, setSel] = useState<string>(start ?? victims[0]?.id ?? "")
  const [highlight, setHighlight] = useState(false)
  const [left, setLeft] = useState(autoPlayMs ? Math.ceil((victims.length * autoPlayMs) / 1000) : 0)
  const v = victims.find((x) => x.id === sel) ?? victims[0]

  useEffect(() => {
    if (!autoPlayMs) return
    let i = Math.max(0, victims.findIndex((x) => x.id === sel))
    const step = setInterval(() => {
      i += 1
      if (i >= victims.length) { clearInterval(step); onClose(); return }
      setSel(victims[i].id)
      setHighlight(true); setTimeout(() => setHighlight(false), autoPlayMs * 0.5)
    }, autoPlayMs)
    const tick = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000)
    return () => { clearInterval(step); clearInterval(tick) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlayMs])

  if (!v) return null
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#0b0f19]/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} onClick={(e) => e.stopPropagation()}
        className="grid max-h-[94svh] w-full max-w-[1180px] grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-3xl bg-white text-[#202124] shadow-2xl">
        <div className="flex items-center gap-3 border-b border-[#e3e6eb] px-6 py-4">
          <span className="grid size-10 place-items-center rounded-2xl bg-[#e8f0fe] text-[#1a73e8]"><BellRingIcon className="size-5" /></span>
          <div>
            <div className="text-[17px] font-medium">Victim alerts sent · {victims.length} {victims.length === 1 ? "person" : "people"}</div>
            <div className="text-[12px] text-[#5f6368]">{state === "locked" ? "The mule account failed video KYC and stays locked." : state === "cleared" ? "The account holder passed video KYC, but the pattern is still reported." : "The mule account's onward transfer is on hold."} Everyone who paid it with a manipulation bit gets this alert, before anyone has complained.</div>
          </div>
          {autoPlayMs ? <span className="ml-auto rounded-full bg-[#f1f3f4] px-3 py-1 text-[11.5px] text-[#5f6368] tabular">Continues in {left}s</span> : null}
          <button type="button" onClick={onClose} className={`${autoPlayMs ? "" : "ml-auto "}grid size-9 place-items-center rounded-full hover:bg-[#f1f3f4]`} aria-label="Close"><XIcon className="size-5" /></button>
        </div>
        <div className="grid min-h-0 grid-cols-[210px_290px_minmax(0,1fr)] gap-5 overflow-y-auto p-5">
          <div className="grid content-start gap-1.5">
            <div className="px-1 text-[11px] tracking-wide text-[#5f6368] uppercase">Alerted</div>
            {victims.map((x) => (
              <button key={x.id} type="button" onClick={() => { setSel(x.id); setHighlight(false) }}
                className={`flex items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-[13px] transition ${x.id === v.id ? "bg-[#e8f0fe] text-[#1967d2]" : "text-[#202124] hover:bg-[#f8f9fa]"}`}>
                <BellRingIcon className="size-3.5 shrink-0" />
                <span className="min-w-0">
                  <span className="block font-medium">{x.name}</span>
                  <span className="block truncate text-[11px] text-[#5f6368]">{x.scam}</span>
                </span>
                <span className="ml-auto text-[12px] text-[#5f6368] tabular">₹{inr(x.amount)}</span>
              </button>
            ))}
          </div>
          <div className="grid content-start gap-2">
            <div className="text-center text-[11px] tracking-wide text-[#5f6368] uppercase">{v.name}'s phone</div>
            <PhoneNotice v={v} state={state} onReport={() => { setHighlight(true); setTimeout(() => setHighlight(false), 1600) }} />
          </div>
          <ComplaintForm v={v} state={state} highlight={highlight} />
        </div>
      </motion.div>
    </div>
  )
}

// ------------------------------------------------------------------ small bells on the network drawing
export interface Pin { node: string; x: number; y: number; victims: Victim[] }

export function AlertPins({ pins, state, onOpen }: { pins: Pin[]; state: AlertState; onOpen: (victimId: string) => void }) {
  const [hover, setHover] = useState<string | null>(null)
  return (
    <>
      {pins.map((p) => {
        const right = p.x < 620
        return (
          <div key={p.node} className={`absolute ${hover === p.node ? "z-30" : "z-10"}`} style={{ left: `${((p.x + 26) / 1000) * 100}%`, top: `${((p.y + 24) / 560) * 100}%` }}
            onMouseEnter={() => setHover(p.node)} onMouseLeave={() => setHover((h) => (h === p.node ? null : h))}>
            <motion.button type="button" onClick={() => onOpen(p.victims[0].id)} initial={{ scale: 0 }} animate={{ scale: 1 }}
              className="relative -translate-x-1/2 -translate-y-1/2 grid size-6 place-items-center rounded-full bg-[#1a73e8] text-white shadow-[0_0_0_3px_#070b16]"
              aria-label={`Alert sent to ${p.victims.map((v) => v.name).join(", ")}`}>
              <span className="absolute inset-0 animate-ping rounded-full bg-[#1a73e8]/60" />
              <BellRingIcon className="relative size-3.5" />
              {p.victims.length > 1 && <span className="absolute -top-1.5 -right-1.5 grid size-4 place-items-center rounded-full bg-white text-[9px] font-bold text-[#1a73e8]">{p.victims.length}</span>}
            </motion.button>
            <AnimatePresence>
              {hover === p.node && (
                <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}
                  className={`absolute top-1/2 w-[304px] -translate-y-1/2 ${right ? "left-0 origin-left pl-6" : "right-0 origin-right pr-6"}`}>
                  {/* the padding is an invisible bridge, so the card stays open while the mouse moves onto it */}
                  <div className="rounded-2xl bg-white p-3 text-left text-[#202124] shadow-2xl">
                  {p.victims.slice(0, 3).map((v) => (
                    <div key={v.id} className="mb-2 last:mb-0">
                      <div className="mb-0.5 flex items-center gap-1.5 text-[10.5px] text-[#5f6368]">
                        <span className="grid size-4 place-items-center rounded bg-[#1a73e8] text-white"><ShieldAlertIcon className="size-3" /></span>
                        SafePay alert to <b className="text-[#202124]">{v.name}</b><span className="ml-auto tabular">₹{inr(v.amount)}</span>
                      </div>
                      <div className="text-[11.5px] leading-snug text-[#3c4043]">{alertText(v, state)}</div>
                    </div>
                  ))}
                  <button type="button" onClick={() => onOpen(p.victims[0].id)} className="mt-1 text-[11.5px] font-medium text-[#1a73e8]">Open alert and complaint →</button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )
      })}
    </>
  )
}
