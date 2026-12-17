import { useEffect, useState } from "react"
import {
  BanIcon, CheckCircle2Icon, ClipboardCopyIcon, ExternalLinkIcon, FingerprintIcon, HourglassIcon,
  PhoneCallIcon, RotateCcwIcon, ShieldAlertIcon, UsersIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { TierBadge } from "@/components/tier-badge"
import {
  api, type AccountStatus, type DecisionV3, type EngineInfo, type OutflowResult, type PaymentV3,
} from "@/lib/api"
import { inr, NORMAL_V3, PRESETS_V3 } from "@/lib/domain"

type BoolField = "new_payee" | "on_call" | "remote" | "is_collect" | "rooted"

const TOGGLES: { field: BoolField; label: string }[] = [
  { field: "new_payee", label: "First payment to this person" },
  { field: "on_call", label: "On a call while paying" },
  { field: "remote", label: "Screen sharing / remote app" },
  { field: "is_collect", label: "Approving a collect request" },
  { field: "rooted", label: "Rooted phone / emulator" },
]

// ---------------------------------------------------------------- payment builder
function PaymentPanel({ payment, onChange, onPay, busy, active }: {
  payment: PaymentV3
  onChange: (p: PaymentV3) => void
  onPay: () => void
  busy: boolean
  active: string | null
}) {
  const set = <K extends keyof PaymentV3>(k: K, v: PaymentV3[K]) => onChange({ ...payment, [k]: v })
  const num = (k: keyof PaymentV3, label: string, step = 1) => (
    <div className="grid gap-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Input type="number" inputMode="decimal" step={step} value={payment[k] as number}
        onChange={(e) => set(k, Number(e.target.value) as never)} />
    </div>
  )
  return (
    <Card>
      <CardHeader>
        <CardTitle>1. Make a payment</CardTitle>
        <CardDescription>Pick a story or set the signals yourself. In a real app the phone reports these.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap gap-1.5">
          {PRESETS_V3.map((p) => (
            <Button key={p.name} size="sm" variant={active === p.name ? "default" : "outline"}
              onClick={() => onChange(p.payment)} title={p.honest ? "honest payment" : "scam / fraud"}>
              <span className={p.honest ? "text-emerald-600" : "text-red-600"}>●</span> {p.name}
            </Button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {num("amount", "Amount (₹)")}
          {num("median", "Your usual payment (₹)")}
          {num("payee_age_days", "Receiving account age (days)")}
          {num("hour", "Time of day (0-23)")}
          {num("hours_since_sim_change", "Hours since SIM change (720 = none)")}
          {num("hours_since_device_change", "Hours since new phone (720 = none)")}
          {num("failed_pin_24h", "Wrong PINs today")}
          {num("txns_last_hour", "Payments in last hour")}
          {num("distance_km", "Distance from usual place (km)")}
          <div className="grid gap-1">
            <Label className="text-xs text-muted-foreground">Started from</Label>
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={payment.started_from}
              onChange={(e) => set("started_from", e.target.value as PaymentV3["started_from"])}>
              <option value="manual">Contact / typed UPI ID</option>
              <option value="qr">Scanned a QR</option>
              <option value="link">Tapped a link</option>
            </select>
          </div>
          <div className="grid gap-1">
            <Label className="text-xs text-muted-foreground">Network</Label>
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={payment.network}
              onChange={(e) => set("network", e.target.value as PaymentV3["network"])}>
              <option value="home">Home Wi-Fi</option>
              <option value="mobile">Mobile data</option>
              <option value="public">Public Wi-Fi</option>
            </select>
          </div>
          <div className="grid gap-1">
            <Label className="text-xs text-muted-foreground">Payee risk (DoT FRI)</Label>
            <select className="h-9 rounded-md border bg-background px-2 text-sm" value={payment.fri}
              onChange={(e) => set("fri", Number(e.target.value))}>
              <option value={0}>Not flagged</option><option value={1}>Medium</option>
              <option value={2}>High</option><option value={3}>Very high</option>
            </select>
          </div>
        </div>
        <div className="grid gap-2">
          {TOGGLES.map((t) => (
            <label key={t.field} className="flex items-center justify-between gap-3 text-sm">
              {t.label}
              <Switch checked={payment[t.field]} onCheckedChange={(v) => set(t.field, v)} />
            </label>
          ))}
        </div>
        <Button size="lg" onClick={onPay} disabled={busy}>{busy ? "Checking…" : `Pay ₹${inr(payment.amount)}`}</Button>
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------- what the payer sees
const SCREEN = {
  "0": { icon: CheckCircle2Icon, tone: "text-emerald-600", bg: "bg-emerald-500/10" },
  "1": { icon: FingerprintIcon, tone: "text-sky-600", bg: "bg-sky-500/10" },
  "2": { icon: HourglassIcon, tone: "text-amber-600", bg: "bg-amber-500/10" },
  "3": { icon: BanIcon, tone: "text-red-600", bg: "bg-red-500/10" },
} as const

function PhoneScreen({ result, error }: { result: DecisionV3 | null; error: string | null }) {
  if (error) return <Card><CardContent className="py-8 text-sm text-destructive">{error}</CardContent></Card>
  if (!result) {
    return (
      <Card>
        <CardHeader><CardTitle>2. What the customer sees</CardTitle></CardHeader>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">Make a payment to see the decision.</CardContent>
      </Card>
    )
  }
  const s = SCREEN[result.tier]
  const Icon = s.icon
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          2. What the customer sees <TierBadge tier={result.tier} label={`Tier ${result.tier}`} />
        </CardTitle>
        <CardDescription>
          Decided by <b>{result.decided_by}</b>
          {result.fallback_reason ? ` (${result.fallback_reason})` : ""}
          {result.risk !== null && ` · model risk ${(result.risk * 100).toFixed(1)}%`}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className={`mx-auto w-full max-w-xs rounded-[2rem] border-8 border-foreground/80 p-5 ${s.bg}`}>
          <div className="grid justify-items-center gap-3 text-center">
            <Icon className={`size-12 ${s.tone}`} />
            <div className="text-lg font-semibold">{result.action.title}</div>
            <ul className="grid gap-1.5 text-left text-sm">
              {result.action.steps.map((step) => <li key={step}>• {step}</li>)}
            </ul>
            {result.tier === "1" && <Button size="sm" variant="outline"><FingerprintIcon /> Touch sensor</Button>}
            {result.tier === "2" && <div className="text-xs text-muted-foreground">You can confirm after the countdown, or cancel now.</div>}
          </div>
        </div>
        {result.reasons.length > 0 && (
          <div className="grid gap-2">
            <div className="text-sm font-medium">Why</div>
            {result.reasons.map((r) => (
              <div key={r.key} className="rounded-lg border p-3 text-sm">
                <div className="flex justify-between gap-2 font-medium">
                  <span>{r.label}</span>
                  <span className="font-mono text-xs text-muted-foreground">+{r.impact.toFixed(1)} {r.unit}</span>
                </div>
                {r.advice && <div className="mt-1 text-muted-foreground">{r.advice}</div>}
              </div>
            ))}
          </div>
        )}
        <div className="text-xs text-muted-foreground">
          Rules backup: {result.rules.score} points (tier {result.rules.tier}). Manipulation bit sent with the payment:{" "}
          <b>{result.manipulation_bit}</b> (only this bit leaves the phone, no call logs or app lists).
        </div>
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------- the mule demo (layer 2)
const VICTIM: PaymentV3 = { ...NORMAL_V3, amount: 5000, median: 500, new_payee: true, on_call: true,
  started_from: "qr", payee_age_days: 1500 }

interface VictimPayment { victim: number; amount: number; at: string; tier: string }

// A ready-to-file complaint for the National Cyber Crime Reporting Portal / 1930 helpline.
// Nothing is filed automatically: the victim reviews it, copies it and files it themselves.
function complaintText(account: string, p: VictimPayment): string {
  return [
    "Category: Online financial fraud (UPI)",
    `Payment: Rs ${inr(p.amount)} by UPI to ${account}`,
    `Date and time: ${p.at}`,
    "What happened: I was on a phone call and was told to scan a QR code / pay. I now believe it was a scam.",
    `Bank notice: the receiving account ${account} was flagged after several people paid it under scam-like conditions, and its onward transfer is on hold.`,
    "Request: please freeze the receiving account and return the held money.",
    "(Add your name, bank, the UPI transaction ID / UTR from your payment history, and the caller's number.)",
  ].join("\n")
}

function ReportBox({ account, payment }: { account: string; payment: VictimPayment }) {
  const [copied, setCopied] = useState(false)
  const text = complaintText(account, payment)
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true) } catch { setCopied(false) }
  }
  return (
    <div className="grid gap-2 rounded-md border bg-background p-3 text-xs">
      <div className="font-medium">Victim {payment.victim}: report in one tap</div>
      <pre className="max-h-40 overflow-auto whitespace-pre-wrap font-mono">{text}</pre>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={copy}><ClipboardCopyIcon /> {copied ? "Copied" : "Copy complaint"}</Button>
        <Button size="sm" variant="outline" asChild>
          <a href="https://cybercrime.gov.in" target="_blank" rel="noopener noreferrer"><ExternalLinkIcon /> cybercrime.gov.in</a>
        </Button>
        <Button size="sm" variant="outline" asChild><a href="tel:1930"><PhoneCallIcon /> Call 1930</a></Button>
      </div>
    </div>
  )
}

function MuleDemo() {
  const account = "rentedaccount@upi"
  const [status, setStatus] = useState<AccountStatus | null>(null)
  const [log, setLog] = useState<string[]>([])
  const [paid, setPaid] = useState<VictimPayment[]>([])
  const [out, setOut] = useState<OutflowResult | null>(null)
  const [n, setN] = useState(0)
  const [busy, setBusy] = useState(false)

  const reset = async () => {
    await api.resetGuard()
    setStatus(null); setLog([]); setOut(null); setN(0); setPaid([])
  }
  // start each visit with a clean server-side guard memory (screen state starts empty anyway)
  useEffect(() => { api.resetGuard().catch(() => undefined) }, [])

  const victimPays = async () => {
    setBusy(true)
    try {
      const k = n + 1
      const r = await api.decide(VICTIM, `victim${k}`, account)
      setN(k)
      setPaid((p) => [...p, { victim: k, amount: VICTIM.amount, at: new Date().toLocaleString("en-IN"), tier: r.tier }])
      setStatus(r.receiving_account ?? null)
      setLog((l) => [...l, `Victim ${k} pays ₹5,000 by QR while on a call (old, clean account). Payer side: tier ${r.tier}, bit ${r.manipulation_bit}.`])
    } finally { setBusy(false) }
  }
  const scammerMoves = async () => {
    setBusy(true)
    try {
      const total = n * 5000 * 0.9
      const r = await api.outflow(account, total)
      setOut(r); setStatus(r)
      setLog((l) => [...l, `Account tries to send ₹${inr(total)} onward (${Math.round(r.pass_through * 100)}% of what came in).`])
    } finally { setBusy(false) }
  }
  const t = status?.thresholds
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><UsersIcon className="size-5" /> 3. Mule demo: victims warn each other without knowing it</CardTitle>
        <CardDescription>
          Each payment carries one bit ("made under manipulation signs"). The receiving bank counts bits from <i>different</i> payers.
          Enough of them put the account on a quiet watch; only money rushing out gets paused.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4 lg:grid-cols-2">
        <div className="grid content-start gap-3">
          <div className="flex flex-wrap gap-2">
            <Button onClick={victimPays} disabled={busy}><PhoneCallIcon /> Victim {n + 1} pays</Button>
            <Button variant="destructive" onClick={scammerMoves} disabled={busy || n === 0}><ShieldAlertIcon /> Scammer moves the money</Button>
            <Button variant="ghost" onClick={reset} disabled={busy}><RotateCcwIcon /> Reset</Button>
          </div>
          <ol className="grid gap-1 text-sm">{log.map((l, i) => <li key={i}>{i + 1}. {l}</li>)}</ol>
        </div>
        <div className="grid content-start gap-3 rounded-lg border p-4">
          <div className="flex items-center justify-between">
            <span className="font-mono text-sm">{account}</span>
            {status?.watched ? <Badge variant="destructive">On watch</Badge> : <Badge variant="outline">Normal</Badge>}
          </div>
          <div className="grid grid-cols-3 gap-2 text-center text-sm">
            <div><div className="text-2xl font-semibold tabular">{status?.flagged_payers ?? 0}</div>flagged payers{t && ` (need ${t.payers})`}</div>
            <div><div className="text-2xl font-semibold tabular">{(status?.guard_score ?? 0).toFixed(1)}</div>score{t && ` (need ${t.score})`}</div>
            <div><div className="text-2xl font-semibold tabular">{Math.round((status?.flagged_share ?? 0) * 100)}%</div>of payers flagged{t && ` (need ${t.share * 100}%)`}</div>
          </div>
          {out && (out.transfer_paused ? (
            <div className="grid gap-2 rounded-md bg-red-500/10 p-3 text-sm">
              <b>Outgoing transfer paused before the money could hop on.</b>
              <span>The account holder can release it with a quick video KYC. A fake mule account cannot.</span>
              <span className="font-medium">Notification each victim receives:</span>
              <span className="italic">"The account {account} you paid has been flagged: several people paid it under scam-like conditions, and the money it tried to move on is on hold. If someone pressured you, report it now. We have prepared the complaint for you below."</span>
              {paid.map((p) => <ReportBox key={p.victim} account={account} payment={p} />)}
              <span className="text-xs text-muted-foreground">Demo only: nothing is filed or sent automatically. In a real app the notification would come from the payer's bank, and the complaint would include the real transaction ID.</span>
            </div>
          ) : (
            <div className="rounded-md bg-emerald-500/10 p-3 text-sm">Transfer allowed: the account is not on watch or is not passing money straight through.</div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------- page
export function PhoneDemo() {
  const [payment, setPayment] = useState<PaymentV3>(PRESETS_V3[0].payment)
  const [result, setResult] = useState<DecisionV3 | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState<EngineInfo | null>(null)
  const active = PRESETS_V3.find((p) => JSON.stringify(p.payment) === JSON.stringify(payment))?.name ?? null

  useEffect(() => { api.v3Info().then(setInfo).catch(() => setInfo(null)) }, [])

  const pay = async () => {
    setBusy(true); setError(null)
    try { setResult(await api.decide(payment)) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="grid gap-4">
      {info && (
        <div className="text-xs text-muted-foreground">
          {info.model_loaded
            ? `Risk model ${info.model_version} loaded · rules always run as backup (take over if the model is missing, slower than ${info.latency_budget_ms} ms, or sees unfamiliar input) · rules floor at ${info.rules_floor_from} points.`
            : `Risk model not loaded (${info.model_error}). The rules are deciding alone.`}
        </div>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <PaymentPanel payment={payment} onChange={(p) => { setPayment(p) }} onPay={pay} busy={busy} active={active} />
        <PhoneScreen result={result} error={error} />
      </div>
      <MuleDemo />
    </div>
  )
}
