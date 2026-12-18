import { useEffect, useRef, useState } from "react"
import { motion } from "motion/react"
import { CheckCircle2Icon, CircleDashedIcon, VideoIcon, XCircleIcon } from "lucide-react"

export type KycProfile = "fake" | "rented" | "honest"

const CHECKS = ["Connecting to a bank officer", "Liveness: blink and turn your head", "Match face with the account photo", "Check the ID document (Aadhaar / PAN)"]

const PROFILE_TEXT: Record<KycProfile, string> = {
  fake: "Fake / freshly opened mule account: nobody matching the account holder can show up.",
  rented: "Rented real person's account: the real owner shows up. In our simulation they pass 50% of the time, a known weakness.",
  honest: "Honest account holder: they show up and pass in about 15 minutes.",
}

// Simulated video KYC. The outcome comes from the account type; the result is sent to the server.
// `auto` = part of the story: the presenter starts it, and it cannot be closed half-way.
export function KycModal({ account, label, profile, auto, autoStart = false, pace = 1, onDone, onClose }: {
  account: string
  label: string
  profile: KycProfile
  auto: boolean
  autoStart?: boolean   // full-run playback: starts by itself
  pace?: number         // 1 = original speed, 2 = twice as slow
  onDone: (pass: boolean) => void
  onClose: () => void
}) {
  const [step, setStep] = useState(-1)
  const [outcome] = useState<boolean>(() => profile === "honest" || (profile === "rented" && Math.random() < 0.5))
  const failAt = profile === "honest" || outcome ? 99 : 2
  const done = useRef(onDone)
  useEffect(() => { done.current = onDone }, [onDone])

  useEffect(() => {
    if (!autoStart) return
    const id = setTimeout(() => setStep((s) => (s < 0 ? 0 : s)), 1200 * pace)
    return () => clearTimeout(id)
  }, [autoStart, pace])

  useEffect(() => {
    if (step < 0) return
    if (step >= CHECKS.length || step > failAt) {
      const id = setTimeout(() => done.current(outcome), 2200 * pace)
      return () => clearTimeout(id)
    }
    const id = setTimeout(() => setStep((s) => s + 1), 900 * pace)
    return () => clearTimeout(id)
  }, [step, failAt, outcome, pace])

  const finished = step >= CHECKS.length || step > failAt
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#0b0f19]/70 p-6 backdrop-blur-sm" onClick={onClose}>
      <motion.div initial={{ scale: 0.94, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} onClick={(e) => e.stopPropagation()}
        className="grid w-full max-w-3xl grid-cols-[1.1fr_1fr] overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="relative grid min-h-[340px] place-items-center bg-[#0b1220]">
          <svg viewBox="0 0 200 150" className="h-3/4">
            <circle cx="100" cy="62" r="30" fill="#2a3550" />
            <path d="M40 150 C45 105 155 105 160 150 Z" fill="#2a3550" />
          </svg>
          {step >= 1 && !finished && (
            <motion.div className="absolute top-[18%] left-[36%] h-[44%] w-[28%] rounded-2xl border-2 border-[#8ab4f8]"
              animate={{ opacity: [0.4, 1, 0.4] }} transition={{ duration: 1, repeat: Infinity }} />
          )}
          {finished && (
            <div className={`absolute inset-x-6 bottom-6 rounded-2xl px-4 py-3 text-center text-[14px] font-medium text-white ${outcome ? "bg-[#188038]" : "bg-[#d93025]"}`}>
              {outcome ? "Identity confirmed. Paused transfers released." : "Could not confirm the account holder. Transfers stay paused."}
            </div>
          )}
          <div className="absolute top-4 left-4 inline-flex items-center gap-1.5 rounded-full bg-[#d93025] px-2.5 py-1 text-[11px] font-medium text-white">
            <span className="size-1.5 animate-pulse rounded-full bg-white" /> Video KYC · simulated
          </div>
        </div>
        <div className="grid content-start gap-3 p-6">
          <div className="flex items-center gap-2 text-[17px] font-medium text-[#202124]"><VideoIcon className="size-5 text-[#1a73e8]" /> Video KYC</div>
          {auto && <div className="w-fit rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-[11px] text-[#1967d2]">Part of the story</div>}
          <div className="text-[13px] text-[#3c4043]">Account <b>{label}</b> <span className="font-mono text-[11px] text-[#5f6368]">({account})</span></div>
          <div className="rounded-xl bg-[#f8f9fa] p-3 text-[12px] text-[#5f6368]">{PROFILE_TEXT[profile]}</div>
          <ul className="grid gap-2 text-[13px]">
            {CHECKS.map((c, i) => {
              const state = step < i ? "todo" : step === i && !finished ? "doing" : i > failAt ? "skip" : i === failAt ? "fail" : "ok"
              return (
                <li key={c} className="flex items-center gap-2">
                  {state === "ok" ? <CheckCircle2Icon className="size-4 text-[#188038]" />
                    : state === "fail" ? <XCircleIcon className="size-4 text-[#d93025]" />
                    : state === "doing" ? <motion.span animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1, ease: "linear" }}><CircleDashedIcon className="size-4 text-[#1a73e8]" /></motion.span>
                    : <CircleDashedIcon className="size-4 text-[#dadce0]" />}
                  <span className={state === "skip" ? "text-[#9aa0a6] line-through" : "text-[#202124]"}>{c}</span>
                </li>
              )
            })}
          </ul>
          {step < 0 && autoStart ? (
            <div className="text-[12px] text-[#5f6368]">Starting…</div>
          ) : step < 0 ? (
            <button type="button" onClick={() => setStep(0)} className="mt-2 h-11 rounded-full bg-[#1a73e8] text-[14px] font-medium text-white">Start video KYC</button>
          ) : finished ? (
            <div className="text-[12px] text-[#5f6368]">{outcome ? "The account is cleared for the watch period." : "The case goes to the cyber cell (1930) with the guard's evidence: which payers were flagged and when."}</div>
          ) : (
            <div className="text-[12px] text-[#5f6368]">Checking…</div>
          )}
        </div>
      </motion.div>
    </div>
  )
}
