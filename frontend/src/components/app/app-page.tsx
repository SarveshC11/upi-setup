import { useState } from "react"
import { AnimatePresence, motion } from "motion/react"
import { BookOpenIcon, CastIcon, PhoneIcon, CardSimIcon, XIcon } from "lucide-react"

import { PhoneFrame } from "@/components/app/phone-chrome"
import { UpiApp, type PhoneState } from "@/components/app/upi-app"
import type { DecisionV3, PaymentV3 } from "@/lib/api"
import { inr } from "@/lib/domain"
import { APP_STORIES, type AppStory } from "@/lib/stories"

const TIER_STYLE: Record<string, { label: string; cls: string }> = {
  "0": { label: "Approved: PIN only", cls: "bg-[#e6f4ea] text-[#137333]" },
  "1": { label: "Extra check: fingerprint", cls: "bg-[#e8f0fe] text-[#1967d2]" },
  "2": { label: "Hold and confirm", cls: "bg-[#fef7e0] text-[#b06000]" },
  "3": { label: "Blocked", cls: "bg-[#fce8e6] text-[#c5221f]" },
}

const phoneOf = (s: AppStory): PhoneState => ({ call: s.call, sharing: Boolean(s.screenShare), simChanged: Boolean(s.simChanged) })

function StoryList({ story, onPick, compact = false }: { story: AppStory; onPick: (s: AppStory) => void; compact?: boolean }) {
  const groups: [string, AppStory[]][] = [
    ["Honest payments", APP_STORIES.filter((s) => s.honest)],
    ["Scams and fraud", APP_STORIES.filter((s) => !s.honest)],
  ]
  return (
    <div className="grid gap-3">
      {groups.map(([title, list]) => (
        <div key={title} className="grid gap-1.5">
          <div className="text-[11px] font-medium tracking-wide text-[#5f6368] uppercase">{title}</div>
          <div className={compact ? "grid gap-1.5" : "flex flex-wrap gap-1.5"}>
            {list.map((s) => (
              <button key={s.id} type="button" onClick={() => onPick(s)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-left text-[13px] transition ${
                  s.id === story.id ? "border-[#1a73e8] bg-[#e8f0fe] text-[#1967d2]" : "border-[#dadce0] bg-white text-[#3c4043] hover:bg-[#f8f9fa]"}`}>
                <span className={`size-2 shrink-0 rounded-full ${s.honest ? "bg-[#34a853]" : "bg-[#ea4335]"}`} />
                {s.name}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function PhoneToggles({ phone, onChange }: { phone: PhoneState; onChange: (p: PhoneState) => void }) {
  const chip = (on: boolean, label: string, Icon: typeof PhoneIcon, toggle: () => void) => (
    <button type="button" onClick={toggle}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] ${on ? "border-[#202124] bg-[#202124] text-white" : "border-[#dadce0] bg-white text-[#3c4043]"}`}>
      <Icon className="size-3.5" /> {label}
    </button>
  )
  return (
    <div className="flex flex-wrap gap-1.5">
      {chip(Boolean(phone.call), "On a call", PhoneIcon, () => onChange({ ...phone, call: phone.call ? undefined : { who: "Unknown", number: "+91 9•••• ••••" } }))}
      {chip(phone.sharing, "Screen sharing", CastIcon, () => onChange({ ...phone, sharing: !phone.sharing }))}
      {chip(phone.simChanged, "SIM just changed", CardSimIcon, () => onChange({ ...phone, simChanged: !phone.simChanged }))}
    </div>
  )
}

function DecisionPeek({ d, p }: { d: DecisionV3 | null; p: PaymentV3 | null }) {
  if (!d || !p) return <div className="text-[13px] text-[#5f6368]">Make a payment in the phone. The bank's decision appears here.</div>
  const t = TIER_STYLE[d.tier]
  return (
    <div className="grid gap-2 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-1 text-[12px] font-medium ${t.cls}`}>{t.label}</span>
        <span className="text-[#5f6368]">₹{inr(p.amount)} · risk <b className="text-[#202124]">{d.risk_score}/100</b> · {d.decided_by}</span>
      </div>
      {d.score_note && <div className="text-[12px] text-[#b06000]">{d.score_note}</div>}
      <div className="text-[#5f6368]">
        Manipulation bit sent to the receiving bank: <b className={d.manipulation_bit ? "text-[#c5221f]" : "text-[#137333]"}>{d.manipulation_bit}</b>
        {" "}· rules backup {d.rules.score} pts (tier {d.rules.tier})
      </div>
    </div>
  )
}

export function AppPage({ onOpenDashboard }: { onOpenDashboard: () => void }) {
  const [story, setStory] = useState<AppStory>(APP_STORIES[0])
  const [phone, setPhone] = useState<PhoneState>(phoneOf(APP_STORIES[0]))
  const [sheet, setSheet] = useState(false)
  const [peek, setPeek] = useState<{ d: DecisionV3 | null; p: PaymentV3 | null }>({ d: null, p: null })
  const pick = (s: AppStory) => { setStory(s); setPhone(phoneOf(s)); setSheet(false); setPeek({ d: null, p: null }) }

  return (
    <div className="app-page">
      <div className="app-phone-col">
        <PhoneFrame sharing={phone.sharing}>
          <UpiApp key={story.id} story={story} phone={phone} onOpenDashboard={onOpenDashboard} onDecision={(d, p) => setPeek({ d, p })} />
        </PhoneFrame>
      </div>

      {/* laptop: the story picker and the bank's view sit next to the phone */}
      <aside className="hidden w-full max-w-md content-start gap-4 sm:grid">
        <section className="grid gap-3 rounded-3xl border border-[#dadce0] bg-white p-5">
          <div className="text-[16px] font-medium text-[#202124]">Pick a story</div>
          <StoryList story={story} onPick={pick} />
        </section>
        <section className="grid gap-2 rounded-3xl border border-[#dadce0] bg-white p-5">
          <div className="flex items-center gap-2 text-[15px] font-medium text-[#202124]">
            <span className={`size-2 rounded-full ${story.honest ? "bg-[#34a853]" : "bg-[#ea4335]"}`} /> {story.name}
            <span className="rounded-full bg-[#f1f3f4] px-2 py-0.5 text-[11px] font-normal text-[#5f6368]">{story.kind}</span>
          </div>
          <p className="text-[13px] text-[#3c4043]">{story.blurb}</p>
          <div className="text-[12px] text-[#5f6368]">What this phone is doing right now (tap to change):</div>
          <PhoneToggles phone={phone} onChange={setPhone} />
        </section>
        <section className="grid gap-2 rounded-3xl border border-[#dadce0] bg-white p-5">
          <div className="text-[15px] font-medium text-[#202124]">What the bank decided</div>
          <DecisionPeek d={peek.d} p={peek.p} />
        </section>
      </aside>

      {/* phone: a floating button opens the story sheet */}
      <button type="button" onClick={() => setSheet(true)} aria-label="Pick a story"
        className="fixed top-1/2 right-0 z-40 grid w-7 -translate-y-1/2 justify-items-center gap-1 rounded-l-xl bg-[#fbbc04] py-3 text-[11px] font-medium text-[#202124] shadow-lg sm:hidden">
        <BookOpenIcon className="size-3.5" />
        <span className="[writing-mode:vertical-rl]">Story</span>
      </button>
      <AnimatePresence>
        {sheet && (
          <motion.div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 sm:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={() => setSheet(false)}>
            <motion.div initial={{ y: 400 }} animate={{ y: 0 }} exit={{ y: 400 }} onClick={(e) => e.stopPropagation()}
              className="max-h-[80svh] overflow-y-auto rounded-t-[28px] bg-white p-5 font-[Roboto_Variable,Roboto,sans-serif]"
              style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))" }}>
              <div className="mb-3 flex items-center justify-between">
                <div className="text-[17px] font-medium text-[#202124]">Pick a story</div>
                <button type="button" onClick={() => setSheet(false)} className="grid size-9 place-items-center rounded-full hover:bg-black/5" aria-label="Close"><XIcon className="size-5" /></button>
              </div>
              <StoryList story={story} onPick={pick} compact />
              <div className="mt-4 grid gap-2 border-t border-[#dadce0] pt-4">
                <div className="text-[12px] text-[#5f6368]">Phone situation</div>
                <PhoneToggles phone={phone} onChange={setPhone} />
              </div>
              {peek.d && <div className="mt-4 border-t border-[#dadce0] pt-4"><DecisionPeek d={peek.d} p={peek.p} /></div>}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
