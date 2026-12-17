import { useEffect, useState } from "react"
import { BatteryMediumIcon, CastIcon, PhoneIcon, SignalIcon, TriangleAlertIcon, WifiIcon } from "lucide-react"
import { motion } from "motion/react"

// On a phone (narrow screen) the app fills the screen and the phone's own status bar is used;
// on a laptop it is drawn inside a phone frame with a drawn status bar.
export function PhoneFrame({ children, sharing }: { children: React.ReactNode; sharing: boolean }) {
  return (
    <div className="phone-shell">
      <div className={`phone-screen ${sharing ? "phone-sharing" : ""}`}>{children}</div>
    </div>
  )
}

function useClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15_000)
    return () => clearInterval(id)
  }, [])
  return now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false })
}

function useCallTimer(active: boolean) {
  const [s, setS] = useState(0)
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setS((x) => x + 1), 1000)
    return () => {
      clearInterval(id)
      setS(0)
    }
  }, [active])
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

export function StatusBar({ call, sharing, simChanged }: {
  call?: { who: string; number: string }
  sharing: boolean
  simChanged: boolean
}) {
  const time = useClock()
  const timer = useCallTimer(Boolean(call))
  const chips = (
    <div className="flex min-w-0 items-center gap-1.5">
      {call && (
        <motion.span initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
          className="inline-flex items-center gap-1 rounded-full bg-[#188038] px-2 py-0.5 text-[11px] font-medium text-white">
          <PhoneIcon className="size-3" /> {timer}
        </motion.span>
      )}
      {sharing && (
        <motion.span initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
          className="inline-flex items-center gap-1 rounded-full bg-[#d93025] px-2 py-0.5 text-[11px] font-medium text-white">
          <CastIcon className="size-3" /> Sharing screen
        </motion.span>
      )}
      {simChanged && (
        <span className="inline-flex items-center gap-1 rounded-full bg-[#fbbc04] px-2 py-0.5 text-[11px] font-medium text-[#202124]">
          <TriangleAlertIcon className="size-3" /> New SIM
        </span>
      )}
    </div>
  )
  return (
    <>
      {/* laptop: a drawn status bar with a punch-hole camera */}
      <div className="relative hidden h-9 shrink-0 items-center justify-between px-6 text-[13px] font-medium text-[#202124] sm:flex">
        <div className="flex items-center gap-2">
          <span className="tabular">{time}</span>
          {chips}
        </div>
        <span className="absolute top-2 left-1/2 size-3.5 -translate-x-1/2 rounded-full bg-[#1f1f1f]" aria-hidden />
        <div className="flex items-center gap-1 text-[#202124]">
          <SignalIcon className="size-3.5" /> <WifiIcon className="size-3.5" /> <BatteryMediumIcon className="size-4" />
        </div>
      </div>
      {/* phone: the real status bar is above; only show the story's phone state */}
      {(call || sharing || simChanged) && <div className="flex shrink-0 px-4 pt-1 sm:hidden">{chips}</div>}
    </>
  )
}

export function Avatar({ initials, color, size = 44, square = false }: {
  initials: string
  color: string
  size?: number
  square?: boolean
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center font-medium text-white ${square ? "rounded-2xl" : "rounded-full"}`}
      style={{ background: color, width: size, height: size, fontSize: size * 0.36 }}
      aria-hidden
    >
      {initials}
    </span>
  )
}

// Our own logo (not any real app's): a blue shield with a rupee sign.
export function SafePayLogo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <path d="M16 2 4 7v8c0 7.5 5.1 13.4 12 15 6.9-1.6 12-7.5 12-15V7L16 2Z" fill="#1a73e8" />
      <path d="M16 2 4 7v8c0 7.5 5.1 13.4 12 15V2Z" fill="#4285f4" />
      <text x="16" y="21" textAnchor="middle" fontSize="13" fontWeight="700" fill="#fff" fontFamily="Roboto Variable, sans-serif">₹</text>
    </svg>
  )
}

// A generic QR-looking pattern (random squares, deterministic from a seed).
export function FakeQr({ seed, size = 150 }: { seed: string; size?: number }) {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const rnd = () => ((h = (h * 1103515245 + 12345) >>> 0) / 2 ** 32)
  const n = 21
  const cells: React.ReactNode[] = []
  const finder = (x: number, y: number) =>
    (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      if (!finder(x, y) && rnd() > 0.52) cells.push(<rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} />)
  const eye = (x: number, y: number) => (
    <g key={`e${x}${y}`}>
      <rect x={x} y={y} width={7} height={7} />
      <rect x={x + 1} y={y + 1} width={5} height={5} fill="#fff" />
      <rect x={x + 2} y={y + 2} width={3} height={3} />
    </g>
  )
  return (
    <svg width={size} height={size} viewBox={`-1 -1 ${n + 2} ${n + 2}`} className="rounded-md bg-white" aria-hidden>
      <g fill="#202124">{cells}{eye(0, 0)}{eye(n - 7, 0)}{eye(0, n - 7)}</g>
    </svg>
  )
}
