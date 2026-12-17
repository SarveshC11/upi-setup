import { useEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence, motion } from "motion/react"
import {
  ArrowLeftIcon, BanIcon, BellIcon, Building2Icon, CheckIcon, ChevronDownIcon, ChevronRightIcon, ClockIcon,
  CreditCardIcon, DeleteIcon, FingerprintIcon, HistoryIcon, HourglassIcon, InfoIcon, LandmarkIcon, LinkIcon,
  MessageSquareIcon, PhoneOffIcon, QrCodeIcon, ReceiptIcon, ScanLineIcon, SearchIcon, ShieldAlertIcon,
  ShieldCheckIcon, SmartphoneIcon, UserRoundIcon, UsersIcon, WalletIcon, XIcon, ZapIcon,
} from "lucide-react"

import { Avatar, FakeQr, SafePayLogo, StatusBar } from "@/components/app/phone-chrome"
import { ReportBox } from "@/components/report-box"
import { api, type DecisionV3, type PaymentV3 } from "@/lib/api"
import { inr } from "@/lib/domain"
import { BUSINESSES, CONTACTS, type AppStory, type Method, type Payee } from "@/lib/stories"

export interface PhoneState {
  call?: { who: string; number: string }
  sharing: boolean
  simChanged: boolean
}

type Screen =
  | "home" | "contacts" | "scan" | "link" | "collect" | "amount" | "pin" | "checking"
  | "success" | "fingerprint" | "hold" | "blocked" | "cancelled"

interface Draft {
  payee: Payee
  method: Method
  amount: number
  note: string
  fromStory: boolean
}

interface Txn { id: string; payee: Payee; amount: number; status: "paid" | "blocked" | "cancelled"; at: Date }

const HOLD_SECONDS = 30 // demo length; the real hold would be a few minutes


function buildPayment(story: AppStory, phone: PhoneState, d: Draft): PaymentV3 {
  // the phone's situation (call, screen share, SIM, time, place) applies to any payment;
  // payee facts (new payee, account age, how the payment started) come from the story's payee
  const base: PaymentV3 = {
    ...story.payment,
    on_call: Boolean(phone.call),
    remote: phone.sharing,
    hours_since_sim_change: phone.simChanged ? Math.min(story.payment.hours_since_sim_change, 6) : 720,
    hours_since_device_change: phone.simChanged ? Math.min(story.payment.hours_since_device_change, 6) : story.payment.hours_since_device_change,
  }
  if (d.fromStory) return { ...base, amount: d.amount }
  return {
    ...base, amount: d.amount, new_payee: false, payee_age_days: 1500, is_collect: false, fri: 0,
    started_from: d.method === "qr" ? "qr" : "manual", median: Math.max(story.payment.median, 300),
  }
}

// ---------------------------------------------------------------- small pieces
function TopBar({ title, onBack, right }: { title?: React.ReactNode; onBack: () => void; right?: React.ReactNode }) {
  return (
    <div className="flex h-14 shrink-0 items-center gap-2 px-2">
      <button type="button" onClick={onBack} className="grid size-10 place-items-center rounded-full hover:bg-black/5" aria-label="Back">
        <ArrowLeftIcon className="size-5" />
      </button>
      <div className="min-w-0 flex-1 truncate text-[17px]">{title}</div>
      {right}
    </div>
  )
}

function Pill({ children, onClick, tone = "blue", disabled = false, full = false }: {
  children: React.ReactNode
  onClick?: () => void
  tone?: "blue" | "outline" | "red" | "dark"
  disabled?: boolean
  full?: boolean
}) {
  const cls = {
    blue: "bg-[#1a73e8] text-white hover:bg-[#1765cc]",
    outline: "border border-[#dadce0] bg-white text-[#1a73e8] hover:bg-[#f8f9fa]",
    red: "bg-[#d93025] text-white hover:bg-[#c5221f]",
    dark: "bg-[#202124] text-white",
  }[tone]
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`inline-flex h-12 items-center justify-center gap-2 rounded-full px-6 text-[15px] font-medium transition disabled:opacity-40 ${cls} ${full ? "w-full" : ""}`}>
      {children}
    </button>
  )
}

function ActionButton({ icon: Icon, label, onClick, pulse }: { icon: typeof QrCodeIcon; label: string; onClick: () => void; pulse?: boolean }) {
  return (
    <button type="button" onClick={onClick} className="group grid justify-items-center gap-1.5 text-center">
      <span className={`relative grid size-14 place-items-center rounded-2xl bg-[#1a73e8] text-white shadow-sm transition group-active:scale-95 ${pulse ? "ring-4 ring-[#fbbc04]/70" : ""}`}>
        <Icon className="size-6" />
        {pulse && <span className="absolute inset-0 animate-ping rounded-2xl bg-[#fbbc04]/30" />}
      </span>
      <span className="text-[11.5px] leading-tight text-[#202124]">{label}</span>
    </button>
  )
}

function WhySheet({ result }: { result: DecisionV3 }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-2xl border border-[#dadce0] bg-white text-left">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-2 px-4 py-3 text-[13px] text-[#5f6368]">
        <span className="inline-flex items-center gap-1.5"><InfoIcon className="size-4" /> Why am I seeing this?</span>
        <ChevronDownIcon className={`size-4 transition ${open ? "rotate-180" : ""}`} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} className="overflow-hidden">
            <div className="grid gap-2 px-4 pb-4 text-[13px]">
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[#1967d2]">Risk {result.risk_score}/100</span>
                <span className="rounded-full bg-[#f1f3f4] px-2 py-0.5 text-[#3c4043]">Decided by {result.decided_by}</span>
              </div>
              {result.reasons.length === 0 && <div className="text-[#5f6368]">Nothing unusual about this payment.</div>}
              {result.reasons.map((r) => (
                <div key={r.key}>
                  <div className="font-medium text-[#202124]">{r.label}</div>
                  <div className="text-[#5f6368]">{r.advice}</div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function Keypad({ onKey, dark = false }: { onKey: (k: string) => void; dark?: boolean }) {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "✓"]
  return (
    <div className="grid grid-cols-3 gap-y-1">
      {keys.map((k) => (
        <button key={k} type="button" onClick={() => onKey(k)}
          className={`h-14 rounded-xl text-2xl transition active:scale-95 ${dark ? "text-white hover:bg-white/10" : "text-[#202124] hover:bg-black/5"} ${k === "✓" ? (dark ? "text-[#8ab4f8]" : "text-[#1a73e8]") : ""}`}
          aria-label={k === "⌫" ? "Delete" : k === "✓" ? "Submit" : k}>
          {k === "⌫" ? <DeleteIcon className="mx-auto size-6" /> : k === "✓" ? <CheckIcon className="mx-auto size-7" /> : k}
        </button>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- the app
export function UpiApp({ story, phone, onDecision, onOpenDashboard }: {
  story: AppStory
  phone: PhoneState
  onDecision?: (d: DecisionV3 | null, p: PaymentV3 | null) => void
  onOpenDashboard?: () => void
}) {
  const [screen, setScreen] = useState<Screen>("home")
  const [draft, setDraft] = useState<Draft | null>(null)
  const [pin, setPin] = useState("")
  const [result, setResult] = useState<DecisionV3 | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [txns, setTxns] = useState<Txn[]>([])
  const [notice, setNotice] = useState(false)
  const [holdLeft, setHoldLeft] = useState(HOLD_SECONDS)
  const [touching, setTouching] = useState(false)
  const [menu, setMenu] = useState(false)
  const [txnId, setTxnId] = useState("")
  const pending = useRef<Promise<DecisionV3> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // (the parent remounts this component for each story) link / collect stories drop a notification
  useEffect(() => {
    if (!story.notification) return
    const id = setTimeout(() => setNotice(true), 900)
    return () => clearTimeout(id)
  }, [story.notification])

  // the hold countdown is real
  useEffect(() => {
    if (screen !== "hold") return
    const id = setInterval(() => setHoldLeft((s) => Math.max(0, s - 1)), 1000)
    return () => clearInterval(id)
  }, [screen])

  const people = useMemo(() => {
    const extra = story.payee.business ? [] : [story.payee]
    return [...extra, ...CONTACTS].slice(0, 8)
  }, [story])
  const shops = useMemo(() => (story.payee.business && story.method !== "qr" ? [story.payee, ...BUSINESSES] : BUSINESSES).slice(0, 4), [story])

  const start = (payee: Payee, method: Method) => {
    const fromStory = payee.upi === story.payee.upi
    setDraft({ payee, method, fromStory, amount: fromStory ? story.payment.amount : (payee.business ? 250 : 500), note: fromStory ? (story.note ?? "") : "" })
    setResult(null); setError(null); setPin("")
    setScreen(method === "collect" ? "collect" : "amount")
  }

  const scan = () => {
    setScreen("scan")
    const qrStory = story.method === "qr"
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => start(qrStory ? story.payee : BUSINESSES[0], "qr"), 1700)
  }

  const proceed = () => {
    if (!draft || !(draft.amount > 0)) return
    const payment = buildPayment(story, phone, draft)
    // the check runs while the person types their PIN
    pending.current = api.decide(payment)
    pending.current.then((d) => onDecision?.(d, payment)).catch(() => undefined)
    setPin("")
    setScreen("pin")
  }

  const submitPin = async () => {
    if (pin.length < 4 || !draft) return
    setScreen("checking")
    try {
      const [d] = await Promise.all([pending.current!, new Promise((r) => setTimeout(r, 900))])
      setResult(d as DecisionV3)
      const tier = (d as DecisionV3).tier
      if (tier === "0") finish("paid")
      else {
        if (tier === "2") setHoldLeft(HOLD_SECONDS)
        setScreen(tier === "1" ? "fingerprint" : tier === "2" ? "hold" : "blocked")
      }
      if (tier === "3") record("blocked")
    } catch (e) {
      setError((e as Error).message)
      setScreen("amount")
    }
  }

  const record = (status: Txn["status"]) => {
    if (!draft) return
    setTxns((t) => [{ id: crypto.randomUUID(), payee: draft.payee, amount: draft.amount, status, at: new Date() }, ...t].slice(0, 5))
  }
  const finish = (status: "paid" | "cancelled") => {
    record(status)
    setTxnId(String(Date.now()).slice(-12))
    setScreen(status === "paid" ? "success" : "cancelled")
  }
  const home = () => {
    if (timer.current) clearTimeout(timer.current)
    setScreen("home"); setDraft(null)
  }
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const onPinKey = (k: string) => {
    if (k === "⌫") setPin((p) => p.slice(0, -1))
    else if (k === "✓") submitPin()
    else setPin((p) => (p.length < 6 ? p + k : p))
  }
  const onAmountKey = (k: string) => {
    if (!draft || draft.method === "collect") return
    if (k === "⌫") setDraft({ ...draft, amount: Math.floor(draft.amount / 10) })
    else if (k === "✓") proceed()
    else setDraft({ ...draft, amount: Math.min(200000, draft.amount * 10 + Number(k)) })
  }

  // a laptop keyboard works too: digits, Backspace, Enter on the amount and PIN screens
  const keyHandler = useRef<(k: string) => void>(() => undefined)
  useEffect(() => {
    keyHandler.current = screen === "pin" ? onPinKey : screen === "amount" ? onAmountKey : () => undefined
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return
      const k = /^[0-9]$/.test(e.key) ? e.key : e.key === "Backspace" ? "⌫" : e.key === "Enter" ? "✓" : null
      if (!k) return
      e.preventDefault()
      keyHandler.current(k)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const hintFor = (s: Screen) => s === "home" && story.hint

  // ------------------------------------------------------------ screens
  let body: React.ReactNode
  switch (screen) {
    case "home":
      body = (
        <div className="flex-1 overflow-y-auto pb-24">
          <div className="flex items-center gap-2 px-4 pt-2 pb-3">
            <div className="flex h-12 flex-1 items-center gap-3 rounded-full bg-[#f1f3f4] px-4 text-[14px] text-[#5f6368]">
              <SearchIcon className="size-5" /> Pay by name or phone number
            </div>
            <div className="relative">
              <button type="button" onClick={() => setMenu(!menu)} className="rounded-full" aria-label="Profile and menu">
                <Avatar initials="S" color="#5f6368" size={40} />
              </button>
              {menu && (
                <div className="absolute top-12 right-0 z-30 w-56 rounded-2xl border border-[#dadce0] bg-white p-1.5 text-[13px] shadow-lg">
                  {onOpenDashboard && (
                    <button type="button" onClick={() => { setMenu(false); onOpenDashboard() }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left hover:bg-[#f1f3f4]">
                      <Building2Icon className="size-4" /> Bank admin dashboard
                    </button>
                  )}
                  <div className="px-3 py-2 text-[11px] text-[#5f6368]">SafePay is a research demo. It is not a real payment app, and no money moves.</div>
                </div>
              )}
            </div>
          </div>

          <div className="mx-4 mb-4 flex items-center gap-3 rounded-3xl bg-gradient-to-br from-[#1a73e8] to-[#4285f4] p-4 text-white">
            <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white"><SafePayLogo size={30} /></span>
            <div className="text-[13px] leading-snug">
              <div className="text-[15px] font-medium">SafePay</div>
              Every payment is checked by a risk model, with bank rules as a backup.
            </div>
          </div>

          <div className="grid grid-cols-4 gap-x-2 gap-y-4 px-4">
            <ActionButton icon={ScanLineIcon} label="Scan any QR code" onClick={scan} pulse={story.method === "qr"} />
            <ActionButton icon={UsersIcon} label="Pay contacts" onClick={() => setScreen("contacts")} pulse={story.method === "contact"} />
            <ActionButton icon={SmartphoneIcon} label="Pay phone number" onClick={() => setScreen("contacts")} />
            <ActionButton icon={LandmarkIcon} label="Bank transfer" onClick={() => setScreen("contacts")} />
            <ActionButton icon={WalletIcon} label="Pay UPI ID" onClick={() => setScreen("contacts")} />
            <ActionButton icon={ReceiptIcon} label="Pay bills" onClick={() => start(BUSINESSES[1], "contact")} />
            <ActionButton icon={ZapIcon} label="Mobile recharge" onClick={() => start(BUSINESSES[1], "contact")} />
            <ActionButton icon={CreditCardIcon} label="Self transfer" onClick={() => setScreen("contacts")} />
          </div>

          <div className="mt-6 px-4">
            <div className="mb-3 text-[16px] font-medium text-[#202124]">People</div>
            <div className="grid grid-cols-4 gap-y-4">
              {people.map((p) => {
                const isStory = p.upi === story.payee.upi
                return (
                  <button key={p.upi} type="button" onClick={() => start(p, "contact")} className="grid justify-items-center gap-1">
                    <span className={`rounded-full ${isStory && story.method === "contact" ? "ring-4 ring-[#fbbc04]/70" : ""}`}>
                      <Avatar initials={p.initials} color={p.color} size={52} />
                    </span>
                    <span className="w-16 truncate text-center text-[12px] text-[#202124]">{p.name.split(" (")[0]}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="mt-6 px-4">
            <div className="mb-3 text-[16px] font-medium text-[#202124]">Businesses</div>
            <div className="grid grid-cols-4 gap-y-4">
              {shops.map((p) => (
                <button key={p.upi} type="button" onClick={() => start(p, "contact")} className="grid justify-items-center gap-1">
                  <Avatar initials={p.initials} color={p.color} size={52} square />
                  <span className="w-16 truncate text-center text-[12px] text-[#202124]">{p.name}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="mt-6 px-4">
            <div className="mb-2 text-[16px] font-medium text-[#202124]">Recent activity</div>
            {txns.length === 0 && <div className="flex items-center gap-2 text-[13px] text-[#5f6368]"><HistoryIcon className="size-4" /> No payments yet</div>}
            {txns.map((t) => (
              <div key={t.id} className="flex items-center gap-3 py-2">
                <Avatar initials={t.payee.initials} color={t.payee.color} size={36} square={t.payee.business} />
                <div className="min-w-0 flex-1 text-[13px]">
                  <div className="truncate text-[#202124]">{t.payee.name}</div>
                  <div className="text-[#5f6368]">{t.at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</div>
                </div>
                <div className={`text-[13px] font-medium ${t.status === "paid" ? "text-[#202124]" : t.status === "blocked" ? "text-[#d93025]" : "text-[#5f6368]"}`}>
                  {t.status === "paid" ? `₹${inr(t.amount)}` : t.status === "blocked" ? "Blocked" : "Cancelled"}
                </div>
              </div>
            ))}
          </div>
        </div>
      )
      break

    case "contacts":
      body = (
        <>
          <TopBar title="Pay contacts" onBack={home} />
          <div className="flex-1 overflow-y-auto px-2">
            {[...people, ...shops].map((p) => (
              <button key={p.upi} type="button" onClick={() => start(p, "contact")}
                className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-[#f1f3f4] ${p.upi === story.payee.upi ? "bg-[#fef7e0]" : ""}`}>
                <Avatar initials={p.initials} color={p.color} size={42} square={p.business} />
                <div className="min-w-0">
                  <div className="truncate text-[15px] text-[#202124]">{p.name}</div>
                  <div className="truncate text-[12px] text-[#5f6368]">{p.upi}</div>
                </div>
              </button>
            ))}
          </div>
        </>
      )
      break

    case "scan":
      body = (
        <div className="relative flex flex-1 flex-col items-center justify-center bg-[#121212] text-white">
          <button type="button" onClick={home} className="absolute top-3 left-3 grid size-10 place-items-center rounded-full bg-white/10" aria-label="Close">
            <XIcon className="size-5" />
          </button>
          <div className="mb-6 text-[15px]">Scan any QR code</div>
          <div className="relative grid size-64 place-items-center">
            {["top-0 left-0 border-t-4 border-l-4 rounded-tl-3xl", "top-0 right-0 border-t-4 border-r-4 rounded-tr-3xl", "bottom-0 left-0 border-b-4 border-l-4 rounded-bl-3xl", "bottom-0 right-0 border-b-4 border-r-4 rounded-br-3xl"].map((c) => (
              <span key={c} className={`absolute size-12 border-white ${c}`} />
            ))}
            <div className="opacity-90"><FakeQr seed={story.method === "qr" ? story.payee.upi : BUSINESSES[0].upi} size={170} /></div>
            <motion.span className="absolute right-4 left-4 h-0.5 bg-[#8ab4f8] shadow-[0_0_12px_#8ab4f8]"
              initial={{ top: "12%" }} animate={{ top: ["12%", "88%", "12%"] }} transition={{ duration: 1.6, repeat: Infinity }} />
          </div>
          <div className="mt-6 text-[13px] text-white/70">Point the camera at a QR code</div>
          <div className="mt-2 max-w-[260px] text-center text-[11px] text-white/50">
            Demo: no real camera. {story.method === "qr" ? `Finds ${story.payee.name}'s QR.` : "This story isn't a QR payment, so it finds a shop QR (Fresh Mart)."}
          </div>
        </div>
      )
      break

    case "collect":
      body = draft && (
        <>
          <TopBar title="Payment request" onBack={home} />
          <div className="flex flex-1 flex-col items-center gap-3 overflow-y-auto px-6 pt-4 text-center">
            <Avatar initials={draft.payee.initials} color={draft.payee.color} size={64} square={draft.payee.business} />
            <div className="text-[18px] text-[#202124]">{draft.payee.name}</div>
            <div className="text-[13px] text-[#5f6368]">{draft.payee.upi}</div>
            <div className="mt-2 text-[13px] text-[#5f6368]">is requesting</div>
            <div className="text-[44px] font-normal text-[#202124]">₹{inr(draft.amount)}</div>
            <div className="rounded-full bg-[#f1f3f4] px-3 py-1 text-[13px] text-[#3c4043]">Cashback activation</div>
            <div className="mt-2 flex w-full items-start gap-2 rounded-2xl bg-[#fef7e0] p-3 text-left text-[12px] text-[#3c4043]">
              <InfoIcon className="mt-0.5 size-4 shrink-0 text-[#e37400]" /> Approving a request sends money from your account. You never need to approve a request to receive money.
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 p-4">
            <Pill tone="outline" onClick={() => finish("cancelled")}>Decline</Pill>
            <Pill onClick={proceed}>Pay</Pill>
          </div>
        </>
      )
      break

    case "amount":
      body = draft && (
        <>
          <TopBar onBack={home} title={
            <div className="flex items-center gap-3">
              <Avatar initials={draft.payee.initials} color={draft.payee.color} size={34} square={draft.payee.business} />
              <div className="min-w-0 leading-tight">
                <div className="truncate text-[15px]">{draft.payee.name}</div>
                <div className="truncate text-[11px] text-[#5f6368]">{draft.payee.upi}</div>
              </div>
            </div>} />
          <div className="flex flex-1 flex-col items-center gap-2 overflow-y-auto px-6 pt-6">
            {draft.method === "link" && (
              <div className="flex items-center gap-1.5 rounded-full bg-[#fce8e6] px-3 py-1 text-[12px] text-[#c5221f]"><LinkIcon className="size-3.5" /> Opened from a link in an SMS</div>
            )}
            {draft.fromStory && story.payment.new_payee && (
              <div className="rounded-full bg-[#f1f3f4] px-3 py-1 text-[12px] text-[#3c4043]">First time paying this person</div>
            )}
            <div className="mt-4 flex items-start text-[#202124]">
              <span className="mt-2 text-[28px]">₹</span>
              <span className={`text-[56px] leading-none tabular ${draft.amount ? "" : "text-[#9aa0a6]"}`}>{draft.amount ? inr(draft.amount) : "0"}</span>
            </div>
            <div className="rounded-full bg-[#f1f3f4] px-4 py-1.5 text-[13px] text-[#5f6368]">{draft.note || "Add a note"}</div>
            <div className="hidden text-[11px] text-[#9aa0a6] sm:block">Type the amount on your keyboard or tap the keys</div>
            {error && <div className="text-[12px] text-[#d93025]">{error}</div>}
          </div>
          <div className="px-4 pb-3">
            <div className="mb-2 flex items-center justify-between rounded-2xl border border-[#dadce0] px-4 py-2.5 text-[13px]">
              <span className="flex items-center gap-2 text-[#202124]"><LandmarkIcon className="size-4 text-[#1a73e8]" /> State Bank of India ••4821</span>
              <ChevronRightIcon className="size-4 text-[#5f6368]" />
            </div>
            <Keypad onKey={onAmountKey} />
            <Pill full onClick={proceed} disabled={!(draft.amount > 0)}>Proceed to pay</Pill>
          </div>
        </>
      )
      break

    case "pin":
      body = draft && (
        <div className="flex flex-1 flex-col bg-white">
          <div className="flex items-center justify-between bg-[#f1f3f4] px-4 py-3 text-[13px]">
            <div>
              <div className="font-medium text-[#202124]">State Bank of India</div>
              <div className="text-[#5f6368]">XXXX4821</div>
            </div>
            <button type="button" onClick={home} className="text-[#1a73e8]">Cancel</button>
          </div>
          <div className="flex items-center justify-between border-b border-[#dadce0] px-4 py-3 text-[13px]">
            <span className="text-[#5f6368]">To: <span className="text-[#202124]">{draft.payee.name}</span></span>
            <span className="text-[17px] font-medium text-[#202124]">₹{inr(draft.amount)}</span>
          </div>
          <div className="flex flex-1 flex-col items-center justify-center gap-6">
            <div className="text-[14px] font-medium tracking-wide text-[#202124]">ENTER UPI PIN</div>
            <div className="flex gap-3">
              {Array.from({ length: 6 }, (_, i) => (
                <span key={i} className={`size-3.5 rounded-full border-2 ${i < pin.length ? "border-[#202124] bg-[#202124]" : "border-[#9aa0a6]"}`} />
              ))}
            </div>
            <div className="text-[11px] text-[#5f6368]">Demo: any 4–6 digits</div>
          </div>
          <div className="bg-[#f8f9fa] px-6 pt-2 pb-4"><Keypad onKey={onPinKey} /></div>
        </div>
      )
      break

    case "checking":
      body = (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-[#202124]">
          <motion.div className="size-16 rounded-full border-4 border-[#e8f0fe] border-t-[#1a73e8]" animate={{ rotate: 360 }} transition={{ duration: 0.8, repeat: Infinity, ease: "linear" }} />
          <div className="text-[15px]">Securely checking this payment…</div>
        </div>
      )
      break

    case "success":
      body = draft && (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-white px-6 text-center">
          <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 260, damping: 16 }}
            className="grid size-24 place-items-center rounded-full bg-[#1a73e8] text-white">
            <CheckIcon className="size-12" strokeWidth={3} />
          </motion.div>
          <div className="mt-2 text-[40px] text-[#202124]">₹{inr(draft.amount)}</div>
          <div className="text-[15px] text-[#202124]">Paid to {draft.payee.name}</div>
          <div className="text-[12px] text-[#5f6368]">UPI transaction ID {txnId}</div>
          {result && result.tier !== "0" && (
            <div className="flex items-center gap-1.5 rounded-full bg-[#e6f4ea] px-3 py-1 text-[12px] text-[#137333]"><ShieldCheckIcon className="size-3.5" /> Confirmed after an extra check</div>
          )}
          {result && <div className="w-full pt-2"><WhySheet result={result} /></div>}
          <div className="mt-4"><Pill onClick={home}>Done</Pill></div>
        </div>
      )
      break

    case "cancelled":
      body = (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="grid size-20 place-items-center rounded-full bg-[#e6f4ea] text-[#137333]"><ShieldCheckIcon className="size-10" /></div>
          <div className="text-[20px] text-[#202124]">Payment cancelled</div>
          <div className="text-[14px] text-[#5f6368]">No money left your account.</div>
          <div className="mt-4"><Pill onClick={home}>Back to home</Pill></div>
        </div>
      )
      break

    case "fingerprint":
      body = draft && result && (
        <div className="relative flex flex-1 flex-col bg-black/40">
          <div className="flex-1" onClick={() => finish("cancelled")} />
          <motion.div initial={{ y: 300 }} animate={{ y: 0 }} className="grid gap-4 rounded-t-[28px] bg-white px-6 pt-6 pb-6 text-center">
            <div className="text-[18px] text-[#202124]">Confirm it's you</div>
            <div className="text-[13px] text-[#5f6368]">
              One extra check for ₹{inr(draft.amount)} to {draft.payee.name}.{" "}
              {result.action.steps[0]?.includes("SMS OTP is skipped") ? "SMS OTP is skipped because your SIM changed recently." : ""}
            </div>
            <button type="button"
              onPointerDown={() => setTouching(true)}
              onPointerUp={() => { setTouching(false); setTimeout(() => finish("paid"), 250) }}
              onPointerLeave={() => setTouching(false)}
              className={`mx-auto grid size-20 place-items-center rounded-full transition ${touching ? "bg-[#1a73e8] text-white" : "bg-[#e8f0fe] text-[#1a73e8]"}`}
              aria-label="Touch the fingerprint sensor">
              <FingerprintIcon className="size-10" />
            </button>
            <div className="text-[12px] text-[#5f6368]">Touch the sensor (demo: tap the icon)</div>
            <WhySheet result={result} />
            <button type="button" onClick={() => finish("cancelled")} className="text-[14px] font-medium text-[#1a73e8]">Cancel payment</button>
          </motion.div>
        </div>
      )
      break

    case "hold": {
      const pct = (HOLD_SECONDS - holdLeft) / HOLD_SECONDS
      body = draft && result && (
        <div className="flex flex-1 flex-col overflow-y-auto bg-[#fef7e0]">
          <div className="grid justify-items-center gap-2 px-6 pt-8 text-center">
            <div className="relative grid size-28 place-items-center">
              <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90">
                <circle cx="50" cy="50" r="44" fill="none" stroke="#feefc3" strokeWidth="8" />
                <circle cx="50" cy="50" r="44" fill="none" stroke="#e37400" strokeWidth="8" strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 44} strokeDashoffset={2 * Math.PI * 44 * (1 - pct)} style={{ transition: "stroke-dashoffset 1s linear" }} />
              </svg>
              <div className="grid justify-items-center">
                <HourglassIcon className="size-6 text-[#e37400]" />
                <span className="text-[22px] font-medium text-[#202124] tabular">0:{String(holdLeft).padStart(2, "0")}</span>
              </div>
            </div>
            <div className="text-[20px] font-medium text-[#202124]">Payment on hold</div>
            <div className="text-[14px] text-[#3c4043]">₹{inr(draft.amount)} to {draft.payee.name} is paused. Take a moment before you confirm.</div>
            <div className="text-[11px] text-[#5f6368]">Demo hold: {HOLD_SECONDS} s. A real app would hold for a few minutes.</div>
          </div>
          <div className="mx-4 mt-4 grid gap-2 rounded-2xl bg-white p-4 text-[13px]">
            <div className="flex items-center gap-2 font-medium text-[#b06000]"><ShieldAlertIcon className="size-4" /> Is someone telling you to pay right now?</div>
            {result.reasons.map((r) => (
              <div key={r.key}><span className="font-medium text-[#202124]">{r.label}.</span> <span className="text-[#5f6368]">{r.advice}</span></div>
            ))}
            <div className="flex items-center gap-1.5 text-[12px] text-[#5f6368]"><BellIcon className="size-3.5" /> A copy of this alert was sent to your email and other devices.</div>
          </div>
          <div className="mt-auto grid gap-2 p-4">
            <Pill tone="blue" full onClick={() => finish("cancelled")}><PhoneOffIcon className="size-4" /> Cancel payment</Pill>
            <Pill tone="outline" full disabled={holdLeft > 0} onClick={() => finish("paid")}>
              {holdLeft > 0 ? <><ClockIcon className="size-4" /> Confirm in {holdLeft}s</> : "I'm sure, confirm payment"}
            </Pill>
          </div>
        </div>
      )
      break
    }

    case "blocked": {
      const scam = result?.evidence !== "takeover"
      body = draft && result && (
        <div className="flex flex-1 flex-col overflow-y-auto bg-white">
          <div className="grid justify-items-center gap-2 bg-[#fce8e6] px-6 pt-8 pb-6 text-center">
            <motion.div initial={{ scale: 0.4, rotate: -20 }} animate={{ scale: 1, rotate: 0 }} className="grid size-20 place-items-center rounded-full bg-[#d93025] text-white">
              <BanIcon className="size-10" />
            </motion.div>
            <div className="text-[20px] font-medium text-[#202124]">{scam ? "Payment stopped: this looks like a scam" : "Payment stopped: we couldn't confirm it's you"}</div>
            <div className="text-[14px] text-[#3c4043]">₹{inr(draft.amount)} to {draft.payee.name} was <b>not sent</b>.</div>
          </div>
          <div className="grid gap-3 p-4 text-[13px]">
            {scam && phone.call && (
              <div className="flex items-center gap-2 rounded-2xl bg-[#202124] p-3 text-white"><PhoneOffIcon className="size-5 text-[#f28b82]" /> Hang up the call now. Banks, police and customer care never ask you to pay to "verify".</div>
            )}
            {result.reasons.map((r) => (
              <div key={r.key} className="rounded-2xl border border-[#dadce0] p-3">
                <div className="font-medium text-[#202124]">{r.label}</div>
                <div className="text-[#5f6368]">{r.advice}</div>
              </div>
            ))}
            {scam ? (
              <>
                <div className="text-[#5f6368]">You can try again later from your own app, once you're sure. If you already paid this person before, report it now:</div>
                <ReportBox title="Report in one tap" info={{
                  account: draft.payee.upi, amount: draft.amount, when: new Date().toLocaleString("en-IN"), attempted: true,
                  how: story.blurb,
                }} />
              </>
            ) : (
              <div className="grid gap-1.5 rounded-2xl bg-[#f1f3f4] p-3 text-[#3c4043]">
                <div className="font-medium text-[#202124]">Verify another way</div>
                <div>We don't trust this phone right now, so we won't call or text it back.</div>
                <div>• Log in to net banking on another device, or visit your branch.</div>
                <div>• Lost your phone, or your SIM stopped working? Call <a className="text-[#1a73e8]" href="tel:1930">1930</a> and your mobile operator.</div>
              </div>
            )}
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <span className="rounded-full bg-[#fce8e6] px-2 py-0.5 text-[#c5221f]">Risk {result.risk_score}/100</span>
              <span className="rounded-full bg-[#f1f3f4] px-2 py-0.5 text-[#3c4043]">Decided by {result.decided_by}</span>
            </div>
          </div>
          <div className="mt-auto p-4"><Pill full onClick={home}>Back to home</Pill></div>
        </div>
      )
      break
    }
  }

  return (
    <div className="relative flex h-full flex-col bg-white font-[Roboto_Variable,Roboto,system-ui,sans-serif] text-[#202124]">
      <StatusBar call={phone.call} sharing={phone.sharing} simChanged={phone.simChanged} />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={screen} className="flex min-h-0 flex-1 flex-col"
          initial={{ opacity: 0, x: 18 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -18 }} transition={{ duration: 0.16 }}>
          {body}
        </motion.div>
      </AnimatePresence>

      {/* notification for link / collect stories */}
      <AnimatePresence>
        {notice && story.notification && screen === "home" && (
          <motion.button type="button" initial={{ y: -120 }} animate={{ y: 0 }} exit={{ y: -120 }}
            onClick={() => {
              setNotice(false)
              if (story.method === "link") {
                setScreen("link")
                setTimeout(() => start(story.payee, "link"), 1300)
              } else start(story.payee, story.method)
            }}
            className="absolute top-10 right-3 left-3 z-20 rounded-3xl bg-[#f1f3f4]/95 p-3 text-left shadow-lg backdrop-blur sm:top-11">
            <div className="flex items-center gap-1.5 text-[11px] text-[#5f6368]">
              {story.method === "link" ? <MessageSquareIcon className="size-3.5" /> : <SafePayLogo size={14} />} {story.notification.app} · now
            </div>
            <div className="mt-0.5 text-[14px] font-medium text-[#202124]">{story.notification.title}</div>
            <div className="text-[13px] leading-snug text-[#3c4043]">{story.notification.body}</div>
          </motion.button>
        )}
      </AnimatePresence>

      {screen === "link" && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-white">
          <div className="rounded-full bg-[#f1f3f4] px-3 py-1 font-mono text-[12px] text-[#5f6368]">bit.ly/eb-pay</div>
          <div className="text-[15px] text-[#202124]">Opening SafePay from a link…</div>
          <motion.div className="h-1 w-40 overflow-hidden rounded-full bg-[#e8f0fe]">
            <motion.div className="h-full bg-[#1a73e8]" initial={{ width: 0 }} animate={{ width: "100%" }} transition={{ duration: 1.2 }} />
          </motion.div>
        </div>
      )}

      {hintFor(screen) && (
        <div className="pointer-events-none absolute right-3 bottom-4 left-3 z-10 flex items-center gap-2 rounded-2xl bg-[#202124] px-4 py-3 text-[13px] text-white shadow-lg">
          <UserRoundIcon className="size-4 shrink-0 text-[#8ab4f8]" /> {story.hint}
        </div>
      )}
    </div>
  )
}
