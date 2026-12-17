// Stories for the phone app (tab 1) and the network dashboard (tab 2).
// Every number here is sent to the real decision service; nothing is decided in the browser.
import type { PaymentV3 } from "@/lib/api"
import { NORMAL_V3 } from "@/lib/domain"

const v3 = (p: Partial<PaymentV3>): PaymentV3 => ({ ...NORMAL_V3, ...p })

// ---------------------------------------------------------------- tab 1: the phone app
export type Method = "contact" | "qr" | "link" | "collect"

export interface Payee {
  name: string
  upi: string
  initials: string
  color: string
  business?: boolean
}

export interface AppStory {
  id: string
  name: string
  honest: boolean
  kind: "everyday" | "hard case" | "manipulation" | "takeover"
  blurb: string
  payee: Payee
  method: Method
  payment: PaymentV3
  note?: string                         // pre-filled payment note
  call?: { who: string; number: string } // the phone is on a call
  screenShare?: boolean
  simChanged?: boolean
  notification?: { app: string; title: string; body: string }
  hint: string
}

export const APP_STORIES: AppStory[] = [
  {
    id: "chai", name: "Chai stall", honest: true, kind: "everyday",
    blurb: "You buy a chai and scan the stall's QR code, like every morning.",
    payee: { name: "Raju Tea Stall", upi: "rajutea@okaxis", initials: "RT", color: "#E37400", business: true },
    method: "qr", payment: v3({ amount: 40, median: 400, network: "mobile", started_from: "qr" }),
    hint: "Tap Scan QR code, then pay.",
  },
  {
    id: "rent", name: "Rent to landlord", honest: true, kind: "everyday",
    blurb: "Monthly rent to the landlord you pay every month.",
    payee: { name: "Mr. Kapoor (Landlord)", upi: "kapoor.r@oksbi", initials: "MK", color: "#1A73E8" },
    method: "contact", payment: v3({ amount: 15000, median: 15000, hour: 10 }), note: "Rent December",
    hint: "Tap Pay contacts, then Mr. Kapoor.",
  },
  {
    id: "hospital", name: "Hospital deposit", honest: true, kind: "hard case",
    blurb: "A big first payment to a hospital. Unusual, but honest: the model asks for one quick fingerprint, nothing more.",
    payee: { name: "City Care Hospital", upi: "citycare@icici", initials: "CC", color: "#188038", business: true },
    method: "qr", payment: v3({ amount: 45000, median: 1200, new_payee: true, payee_age_days: 3000, hour: 11, started_from: "qr" }),
    hint: "Tap Scan QR code at the billing desk.",
  },
  {
    id: "olx-buyer", name: "Buying on OLX (on a call)", honest: true, kind: "hard case",
    blurb: "You're on a call with an honest seller and paying them for a used cycle. Looks a bit like a scam, so: fingerprint only.",
    payee: { name: "Anil (OLX seller)", upi: "anil.cycles@okhdfc", initials: "AN", color: "#9334E6" },
    method: "contact", payment: v3({ amount: 2500, median: 1500, new_payee: true, on_call: true, payee_age_days: 900 }),
    call: { who: "Anil OLX", number: "+91 98•••• 4410" }, note: "Cycle",
    hint: "Tap Pay contacts, then Anil.",
  },
  {
    id: "refund", name: "Fake refund call", honest: false, kind: "manipulation",
    blurb: "A caller says your refund is stuck and asks you to 'pay ₹2,500 to verify'. The payment is put on hold.",
    payee: { name: "Refund Desk", upi: "refund.help@ybl", initials: "RD", color: "#D93025" },
    method: "contact", payment: v3({ amount: 2500, median: 800, new_payee: true, on_call: true, payee_age_days: 400 }),
    call: { who: "Unknown", number: "+91 70•••• 1932" }, note: "verification",
    hint: "The caller says: tap Pay contacts → Refund Desk.",
  },
  {
    id: "qr-receive", name: "\"Scan to receive money\"", honest: false, kind: "manipulation",
    blurb: "A fake OLX buyer sends a QR and says 'scan it to receive ₹4,000'. Scanning a QR always PAYS.",
    payee: { name: "Vikram (buyer)", upi: "vikram.k77@paytm", initials: "VK", color: "#D93025" },
    method: "qr", payment: v3({ amount: 4000, median: 600, new_payee: true, on_call: true, started_from: "qr", payee_age_days: 8 }),
    call: { who: "Vikram OLX", number: "+91 88•••• 2071" },
    hint: "The caller says: tap Scan QR code.",
  },
  {
    id: "screenshare", name: "Fake customer care + screen share", honest: false, kind: "manipulation",
    blurb: "You searched for a helpline, called a fake one, and they asked you to install a screen-sharing app.",
    payee: { name: "Support Team", upi: "care.support@axl", initials: "ST", color: "#D93025" },
    method: "contact", payment: v3({ amount: 25000, median: 600, new_payee: true, on_call: true, remote: true, payee_age_days: 12 }),
    call: { who: "Customer Care", number: "+91 62•••• 8890" }, screenShare: true,
    hint: "The caller says: tap Pay contacts → Support Team.",
  },
  {
    id: "phishing", name: "SMS link: \"electricity cut tonight\"", honest: false, kind: "manipulation",
    blurb: "An SMS says your power will be cut at 9:30 pm unless you pay now through a link.",
    payee: { name: "Electricity Bill Desk", upi: "ebill.pay@ibl", initials: "EB", color: "#D93025", business: true },
    method: "link", payment: v3({ amount: 2000, median: 600, new_payee: true, started_from: "link", hour: 21, payee_age_days: 10 }),
    notification: { app: "Messages", title: "VK-ELECBD", body: "Dear customer, your electricity will be disconnected tonight 9:30 PM. Pay pending bill now: http://bit.ly/eb-pay" },
    hint: "Tap the SMS notification at the top.",
  },
  {
    id: "collect", name: "Fake merchant collect request", honest: false, kind: "manipulation",
    blurb: "A 'store' sends a collect request. Approving a collect request SENDS money; it never receives it.",
    payee: { name: "QuickMart Rewards", upi: "quickmart.rewards@ybl", initials: "QM", color: "#D93025", business: true },
    method: "collect", payment: v3({ amount: 2999, median: 600, new_payee: true, is_collect: true, payee_age_days: 15 }),
    notification: { app: "SafePay", title: "Payment request ₹2,999", body: "QuickMart Rewards is requesting ₹2,999 · 'Cashback activation'" },
    hint: "Tap the request notification at the top.",
  },
  {
    id: "simswap", name: "SIM swap (account takeover)", honest: false, kind: "takeover",
    blurb: "A fraudster got a duplicate of your SIM, set up the app on their phone at 2 am, and is emptying the account.",
    payee: { name: "Rohit S", upi: "rohit.s1@okicici", initials: "RS", color: "#D93025" },
    method: "contact", payment: v3({ amount: 45000, median: 1000, network: "mobile", new_payee: true, hours_since_sim_change: 3, hours_since_device_change: 2, failed_pin_24h: 2, hour: 2, distance_km: 400, payee_age_days: 7 }),
    simChanged: true,
    hint: "Tap Pay contacts → Rohit S.",
  },
  {
    id: "stolen", name: "Stolen phone", honest: false, kind: "takeover",
    blurb: "A thief has your unlocked phone and is sending money out quickly, late at night, far from home.",
    payee: { name: "Sunny", upi: "sunny.x@ybl", initials: "SU", color: "#D93025" },
    method: "contact", payment: v3({ amount: 30000, median: 600, new_payee: true, txns_last_hour: 5, failed_pin_24h: 3, hour: 1, distance_km: 300, payee_age_days: 15 }),
    hint: "Tap Pay contacts → Sunny.",
  },
]

// Regular contacts shown on the home screen (the story's payee is added in front).
export const CONTACTS: Payee[] = [
  { name: "Mom", upi: "sunita.m@oksbi", initials: "M", color: "#E8710A" },
  { name: "Arjun", upi: "arjun.k@okaxis", initials: "A", color: "#1A73E8" },
  { name: "Neha", upi: "neha.p@ybl", initials: "N", color: "#188038" },
  { name: "Kabir", upi: "kabir99@okhdfc", initials: "K", color: "#9334E6" },
  { name: "Riya", upi: "riya.s@ibl", initials: "R", color: "#D01884" },
  { name: "Dev", upi: "dev.m@okicici", initials: "D", color: "#129EAF" },
]
export const BUSINESSES: Payee[] = [
  { name: "Fresh Mart", upi: "freshmart@icici", initials: "FM", color: "#188038", business: true },
  { name: "Airtel", upi: "airtel@axis", initials: "AI", color: "#D93025", business: true },
  { name: "Swiggy", upi: "swiggy@icici", initials: "SW", color: "#E8710A", business: true },
  { name: "Metro Card", upi: "metro@sbi", initials: "MC", color: "#1A73E8", business: true },
]

// ---------------------------------------------------------------- tab 2: network stories
export type Role = "victim" | "mule" | "attacker" | "cashout" | "customer" | "shop" | "supplier" | "troll" | "crowd"

export interface NetNode {
  id: string
  label: string
  sub?: string
  role: Role
  x: number          // 0..1000
  y: number          // 0..560
}

export type NetStep =
  | { kind: "pay"; from: string; to: string; payment: PaymentV3; t: number; say: string; scam?: string }
  | { kind: "move"; from: string; to: string; amount: number; t: number; say: string }
  | { kind: "kyc"; account: string; t: number; say: string }
  | { kind: "notify"; t: number; say: string }

export interface NetStory {
  id: string
  name: string
  honest: boolean
  summary: string
  lesson: string
  nodes: NetNode[]
  crowds?: { prefix: string; node: string }[]   // many payer ids drawn as one node
  steps: NetStep[]
  kycProfile: "fake" | "rented" | "honest"
}

const OLD = 1800 // a rented, years-old account: layer 1 alone cannot tell it from a normal one
const victimPay = (amount: number, median: number, how: Partial<PaymentV3>) =>
  v3({ amount, median, new_payee: true, payee_age_days: OLD, ...how })

const arc = (n: number, x: number, top: number, bottom: number) =>
  Array.from({ length: n }, (_, i) => ({ x: x + Math.sin((i / (n - 1)) * Math.PI) * 60, y: top + ((bottom - top) * i) / (n - 1) }))

const vpos = arc(6, 185, 60, 480)
const SHOP_NAMES = ["Priya", "Sameer", "Lata", "Farhan", "Gita", "Omar"]
const SHOP_SLOTS = [10, 3, 18, 7, 24, 14]   // step at which each drawn customer pays
const VICTIMS = [
  ["asha", "Asha", "fake refund call"],
  ["ravi", "Ravi", "'scan to receive' QR"],
  ["meena", "Meena", "SMS link"],
  ["imran", "Imran", "screen share"],
  ["kavya", "Kavya", "QR on a call"],
  ["joseph", "Joseph", "fake collect"],
] as const

export const NET_STORIES: NetStory[] = [
  {
    id: "mule", name: "Scam ring with a rented mule account", honest: false, kycProfile: "fake",
    crowds: [{ prefix: "extra", node: "morevictims" }],
    summary: "Six people are scammed in different ways. All of them pay the same 5-year-old rented account. The model alone only asks each victim for a fingerprint, which they pass because it really is them.",
    lesson: "No victim has complained yet, but their phones each sent one 'manipulation bit'. Together they put the mule on watch, its onward transfer is locked, and the money that already hopped is traced and held.",
    nodes: [
      ...VICTIMS.map(([id, label, sub], i) => ({ id, label, sub, role: "victim" as const, ...vpos[i] })),
      { id: "morevictims", label: "More victims", sub: "added live", role: "crowd", x: 330, y: 488 },
      { id: "mule", label: "rentedacc@upi", sub: "5-year-old rented account", role: "mule", x: 470, y: 280 },
      { id: "hopB", label: "Attacker phone B", sub: "next hop", role: "attacker", x: 745, y: 140 },
      { id: "hopC", label: "Attacker phone C", sub: "next hop", role: "attacker", x: 745, y: 430 },
      { id: "atm", label: "Cash-out", sub: "ATM / crypto", role: "cashout", x: 935, y: 300 },
    ],
    steps: [
      { kind: "pay", from: "asha", to: "mule", t: 10, scam: "fake refund call", payment: victimPay(2500, 900, { on_call: true }),
        say: "Asha is told on a call to 'pay ₹2,500 to release your refund'. Her phone: on a call + new payee." },
      { kind: "pay", from: "ravi", to: "mule", t: 34, scam: "'scan to receive'", payment: victimPay(3000, 1200, { on_call: true, started_from: "qr" }),
        say: "Ravi scans a QR a fake OLX buyer sent him, 'to receive money'." },
      { kind: "move", from: "mule", to: "hopB", amount: 4500, t: 48,
        say: "The mule quickly passes ₹4,500 on to attacker phone B. Nobody is watching yet, so it goes through." },
      { kind: "pay", from: "meena", to: "mule", t: 62, scam: "SMS link", payment: victimPay(1500, 700, { started_from: "link" }),
        say: "Meena pays an 'electricity bill' from an SMS link. That's the third person with a manipulation bit." },
      { kind: "pay", from: "imran", to: "mule", t: 80, scam: "screen share", payment: victimPay(45000, 500, { on_call: true, remote: true }),
        say: "Imran is on a call with screen sharing on, paying ₹45,000. Layer 1 blocks this one at his phone: the money never leaves." },
      { kind: "pay", from: "kavya", to: "mule", t: 96, scam: "QR on a call", payment: victimPay(4000, 1500, { on_call: true, started_from: "qr" }),
        say: "Kavya scans a QR while on a call. The account is already on watch, so the payment comes in but is watched." },
      { kind: "pay", from: "joseph", to: "mule", t: 112, scam: "fake collect", payment: victimPay(2500, 1000, { is_collect: true }),
        say: "Joseph approves a fake 'cashback' collect request." },
      { kind: "move", from: "mule", to: "hopC", amount: 9000, t: 124,
        say: "The mule tries to rush ₹9,000 out to attacker phone C." },
      { kind: "move", from: "hopB", to: "atm", amount: 4500, t: 140,
        say: "Attacker phone B tries to cash out the ₹4,500 it got earlier." },
      { kind: "notify", t: 150,
        say: "Each victim gets an alert with a ready-filled 1930 complaint. They can report in one tap." },
      { kind: "kyc", account: "mule", t: 170,
        say: "The bank asks the account holder for a video KYC to release the money." },
    ],
  },
  {
    id: "shop", name: "Busy small business (honest)", honest: true, kycProfile: "honest",
    summary: "Sharma Kirana gets lots of QR payments. Three customers happen to be on a call while paying, so their phones send a manipulation bit.",
    lesson: "The score and payer count reach the limit, but 3 flagged payers out of 26 is only 12%, below 30%. The shop is never watched, and its ₹9,000 payment to the wholesaler goes through.",
    crowds: [{ prefix: "more", node: "crowd" }],
    nodes: [
      ...arc(6, 185, 60, 450).map((p, i) => ({ id: `cust${i}`, label: SHOP_NAMES[i], sub: i % 2 ? "QR payment" : "on a call", role: "customer" as const, ...p })),
      { id: "crowd", label: "+20 more customers", sub: "everyday QR payments", role: "crowd", x: 330, y: 488 },
      { id: "shop", label: "Sharma Kirana", sub: "small business", role: "shop", x: 480, y: 280 },
      { id: "supplier", label: "Wholesaler", sub: "stock purchase", role: "supplier", x: 850, y: 280 },
    ],
    steps: [
      ...Array.from({ length: 26 }, (_, i): NetStep => {
        // drawn customers pay at these steps; the three on a call come late in the day, when
        // the shop has already had many ordinary customers (that is what the share rule uses)
        const slot = SHOP_SLOTS.indexOf(i)
        const name = slot >= 0 ? SHOP_NAMES[slot] : ""
        const onCall = slot >= 0 && slot % 2 === 0
        return {
          kind: "pay", from: slot >= 0 ? `cust${slot}` : `more${i}`, to: "shop", t: 5 + i * 6,
          payment: onCall
            ? v3({ amount: 2500, median: 1500, new_payee: true, on_call: true, payee_age_days: 2500 })
            : v3({ amount: 150 + ((i * 97) % 450), median: 300, network: "mobile", started_from: "qr", payee_age_days: 2500 }),
          say: onCall ? `${name} pays ₹2,500 while on a call ordering groceries: bit +1.`
            : slot >= 0 ? `${name} scans the shop QR: no bit.` : "Another customer scans the shop QR.",
        }
      }),
      { kind: "move", from: "shop", to: "supplier", amount: 9000, t: 170,
        say: "The shop pays the wholesaler ₹9,000 for new stock." },
    ],
  },
  {
    id: "seller", name: "Honest online seller (look-alike)", honest: true, kycProfile: "honest",
    summary: "Priya sells furniture online. Buyers call her and pay deposits while on the phone, so it looks just like a scam pattern.",
    lesson: "She does get put on watch, and one transfer is paused. A 15-minute video KYC releases it, and she keeps receiving money the whole time. This is the honest cost, and we measure it.",
    nodes: [
      ...arc(4, 190, 110, 450).map((p, i) => ({ id: `buyer${i}`, label: ["Ankit", "Rhea", "Tom", "Zoya"][i], sub: "buyer, on a call", role: "customer" as const, ...p })),
      { id: "seller", label: "Priya's Furniture", sub: "online seller", role: "shop", x: 480, y: 280 },
      { id: "carpenter", label: "Carpenter", sub: "supplier", role: "supplier", x: 850, y: 280 },
    ],
    steps: [
      ...[0, 1, 2, 3].map((i): NetStep => ({
        kind: "pay", from: `buyer${i}`, to: "seller", t: 10 + i * 15,
        payment: v3({ amount: 2500, median: 1200, new_payee: true, on_call: true, payee_age_days: 1800 }),
        say: `${["Ankit", "Rhea", "Tom", "Zoya"][i]} pays a ₹2,500 deposit while on a call with Priya: bit +1.`,
      })),
      { kind: "move", from: "seller", to: "carpenter", amount: 8000, t: 80,
        say: "Priya pays the carpenter ₹8,000 from the deposits." },
      { kind: "kyc", account: "seller", t: 90, say: "Priya is asked for a quick video KYC." },
    ],
  },
  {
    id: "trolls", name: "Troublemakers try to frame a shop", honest: true, kycProfile: "honest",
    summary: "Five people pay a shop ₹100 each while pretending to be on a call, hoping to get it frozen.",
    lesson: "Tiny payments carry almost no weight (₹100 counts 0.05), and the model sees no real risk, so no bit is set. The shop is never watched.",
    nodes: [
      ...arc(5, 190, 80, 480).map((p, i) => ({ id: `troll${i}`, label: `Troll ${i + 1}`, sub: "₹100 'on a call'", role: "troll" as const, ...p })),
      { id: "target", label: "Gupta Medical", sub: "targeted shop", role: "shop", x: 480, y: 280 },
      { id: "distributor", label: "Distributor", sub: "medicine stock", role: "supplier", x: 850, y: 280 },
    ],
    steps: [
      ...[0, 1, 2, 3, 4].map((i): NetStep => ({
        kind: "pay", from: `troll${i}`, to: "target", t: 5 + i * 4,
        payment: v3({ amount: 100, median: 300, new_payee: true, on_call: true, started_from: "qr", payee_age_days: 2500 }),
        say: `Troll ${i + 1} pays ₹100 while 'on a call'.`,
      })),
      { kind: "move", from: "target", to: "distributor", amount: 6000, t: 40,
        say: "The shop pays its distributor ₹6,000." },
    ],
  },
]

export const minutesToClock = (m: number) => {
  const total = Math.round(9 * 60 + m) // stories start at 09:00 on day 1
  const day = Math.floor(total / 1440) + 1
  const h = Math.floor((total % 1440) / 60)
  const mm = total % 60
  return `Day ${day} · ${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`
}
