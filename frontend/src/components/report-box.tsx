import { useState } from "react"
import { ClipboardCopyIcon, ExternalLinkIcon, PhoneCallIcon } from "lucide-react"

import { inr } from "@/lib/domain"

export interface ComplaintInfo {
  account: string
  amount: number
  when: string
  how: string            // what happened, in the victim's words
  flagged?: boolean      // the receiving account was flagged by the guard
  attempted?: boolean    // the payment was stopped (an attempt, not a loss)
}

// A ready-to-file complaint for the National Cyber Crime Reporting Portal / 1930 helpline.
// Nothing is filed automatically: the person reviews it, copies it and files it themselves.
export function complaintText(c: ComplaintInfo): string {
  return [
    "Category: Online financial fraud (UPI)",
    `${c.attempted ? "Attempted payment" : "Payment"}: Rs ${inr(c.amount)} by UPI to ${c.account}`,
    `Date and time: ${c.when}`,
    `What happened: ${c.how}`,
    ...(c.flagged
      ? [`Bank notice: the receiving account ${c.account} was flagged after several people paid it under scam-like conditions, and its onward transfer is on hold.`]
      : []),
    c.attempted
      ? "Request: please investigate the receiving account and the caller's number."
      : "Request: please freeze the receiving account and return the held money.",
    "(Add your name, bank, the UPI transaction ID / UTR from your payment history, and the caller's number.)",
  ].join("\n")
}

export function ReportBox({ info, title, dark = false }: { info: ComplaintInfo; title?: string; dark?: boolean }) {
  const [copied, setCopied] = useState(false)
  const text = complaintText(info)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  const btn = dark
    ? "border-white/15 bg-white/5 text-white hover:bg-white/10"
    : "border-[#dadce0] bg-white text-[#1a73e8] hover:bg-[#f1f3f4]"
  return (
    <div className={`grid gap-2 rounded-2xl border p-3 text-xs ${dark ? "border-white/10 bg-white/5 text-white/85" : "border-[#dadce0] bg-[#f8f9fa] text-[#202124]"}`}>
      {title && <div className="text-[13px] font-medium">{title}</div>}
      <pre className="max-h-36 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-snug">{text}</pre>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={copy} className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 font-medium ${btn}`}>
          <ClipboardCopyIcon className="size-3.5" /> {copied ? "Copied" : "Copy complaint"}
        </button>
        <a href="https://cybercrime.gov.in" target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 font-medium ${btn}`}>
          <ExternalLinkIcon className="size-3.5" /> cybercrime.gov.in
        </a>
        <a href="tel:1930" className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 font-medium ${btn}`}>
          <PhoneCallIcon className="size-3.5" /> Call 1930
        </a>
      </div>
    </div>
  )
}
