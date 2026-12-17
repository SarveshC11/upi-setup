// Typed client for the decision service (service/api.py). All scoring happens on the server.

export type Tier = "0" | "W" | "1" | "2" | "3"
export type Network = "home" | "mobile" | "public"

export interface Payment {
  amount: number
  median: number
  network: Network
  new_device: boolean
  new_payee: boolean
  velocity: boolean
  sim_change: boolean
  remote: boolean
  far_location: boolean
  fri: number
}

export interface ScoreResult {
  score: number
  raw_total: number
  tier: Tier
  tier_name: string
  breakdown: { signal: string; points: number }[]
  thresholds: number[]
  policy_version: string
}

export interface CompareResult {
  engine: ScoreResult
  baselines: Record<string, Tier>
  tier_names: Record<Tier, string>
  ml: MLChallengerResult | null
}

export interface MLChallengerResult {
  attack_probability: number
  risk_score: number
  recommended_tier: Tier
  tier_name: string
  model_version: string
}

export interface Policy {
  weights: Record<string, number>
  base_thresholds: number[]
  thresholds: number[]
  shift: number
  score_cap: number
  policy_version: string
  strictness_range: [number, number]
}

export interface Point {
  shift: number
  friction: number
  prevented_pct: number
  extra: number
}

export interface BaselinePoint extends Omit<Point, "shift"> {
  name: string
}

export interface Simulation {
  curve: Point[]
  baselines: BaselinePoint[]
  current: Point
  n_legit: number
  n_attacks: number
  seed: number
  evasive: boolean
  policy_version: string
  elapsed_ms: number
}

export interface SimulateRequest {
  seed: number
  n_users: number
  payments_per_user: number
  attacks_per_type: number
  evasive: boolean
  shift_start: number
  shift_stop: number
  shift_step: number
}

export interface Decision {
  timestamp: string
  inputs: Payment
  score: number
  raw_total: number
  breakdown: { signal: string; points: number }[]
  tier: Tier
  thresholds: number[]
  policy_version: string
}

// ---------------------------------------------------------------- v3: one decision per payment
export type StartedFrom = "manual" | "qr" | "link"

export interface PaymentV3 {
  amount: number
  median: number
  network: Network
  new_payee: boolean
  fri: number
  hour: number
  hours_since_sim_change: number
  hours_since_device_change: number
  txns_last_hour: number
  payee_age_days: number
  is_collect: boolean
  on_call: boolean
  remote: boolean
  rooted: boolean
  failed_pin_24h: number
  distance_km: number
  started_from: StartedFrom
}

export interface Reason {
  key: string
  label: string
  impact: number
  unit: string
  advice: string
}

export interface AccountStatus {
  account: string
  payments: number
  flagged_payers: number
  guard_score: number
  flagged_share: number
  watched: boolean
  status?: AccountState
  thresholds?: { score: number; payers: number; share: number; pass_through: number } | null
}

export type AccountState = "normal" | "watched" | "paused" | "traced" | "kyc_cleared" | "kyc_failed"

export interface DecisionV3 {
  tier: "0" | "1" | "2" | "3"
  tier_name: string
  decided_by: string
  fallback_reason: string | null
  risk: number | null
  risk_score: number
  score_note: string | null
  rules: { score: number; tier: Tier; breakdown: { signal: string; points: number }[] }
  reasons: Reason[]
  evidence: "manipulation" | "takeover" | "general"
  action: { title: string; steps: string[] }
  manipulation_bit: number
  model_version: string | null
  receiving_account?: AccountStatus | null
}

export interface EngineInfo {
  model_loaded: boolean
  model_error: string | null
  model_version: string | null
  latency_budget_ms: number | null
  rules_floor_from: number
  candidate?: string | null
  tier_thresholds?: Record<string, number> | null
  tier_bands?: Record<string, [number, number]>
  guard?: GuardSettings
}

export interface GuardSettings {
  score: number
  payers: number
  share: number
  full_weight_amount: number
  half_life_hours: number
  lookback_hours: number
  watch_hours: number
  window_hours: number
  pass_through: number
  min_amount: number
}

export interface OutflowResult extends AccountStatus {
  transfer_paused: boolean
  pass_through: number
  hold_reason: string | null
  held_amount: number
}

export interface NetAccount {
  id: string
  status: AccountState
  watched: boolean
  watch_since: number | null
  watch_until: number | null
  guard_score: number
  flagged_payers: number
  flagged_share: number
  payments_in: number
  received: number
  sent: number
  held: number
  traced_to_hold: number
  traced_from: string[]
  kyc: "pass" | "fail" | null
}

export interface NetPayment {
  id: string
  from: string
  to: string
  amount: number
  ts_minutes: number
  bit: number
  tier: string
  delivered: boolean
  risk_score: number | null
  guard_score: number
  flagged_payers: number
  flagged_share: number
  starts_watch: boolean
}

export interface NetTransfer {
  id: string
  from: string
  to: string | null
  amount: number
  ts_minutes: number
  pass_through: number
  watched: boolean
  paused: boolean
  was_paused: boolean
  released: boolean
  hold_reason: string | null
  held_amount: number
  traced: boolean
}

export interface NetworkState {
  now_minutes: number
  settings: GuardSettings
  accounts: NetAccount[]
  payments: NetPayment[]
  transfers: NetTransfer[]
}

export interface PolicyResult {
  policy: string
  label: string
  scam_money_stopped_pct: number | null
  scam_money_stopped_min: number | null
  scam_money_stopped_max: number | null
  takeover_pct: number | null
  manipulation_pct: number | null
  honest_delayed_per_1000: number | null
  honest_step_up_per_1000: number | null
  honest_hold_or_block_per_1000: number | null
  honest_accounts_paused: number | null
  ordinary_accounts_paused: number | null
}

export interface Results {
  available: boolean
  synthetic?: boolean
  seeds?: string
  policies: PolicyResult[]
  where_money_was?: Record<string, number | null>
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const detail = (data as { detail?: unknown }).detail
    throw new Error(typeof detail === "string" ? detail : `The service returned HTTP ${res.status}.`)
  }
  return data as T
}

export const api = {
  health: () => call<{ status: string; policy_version: string; config_fingerprint: string }>("/health"),
  policy: () => call<Policy>("/policy"),
  updatePolicy: (body: { shift?: number; weights?: Record<string, number>; reset?: boolean }) =>
    call<Policy>("/policy", body),
  compare: (p: Payment) => call<CompareResult>("/compare", p),
  simulate: (req: SimulateRequest) => call<Simulation>("/simulate", req),
  decisions: (limit = 50) => call<{ decisions: Decision[] }>(`/decisions?limit=${limit}`),
  v3Info: () => call<EngineInfo>("/v3/info"),
  decide: (payment: PaymentV3, payer_id?: string, payee_id?: string, ts_minutes?: number) =>
    call<DecisionV3>("/v3/decide", { payment, payer_id, payee_id, ts_minutes }),
  outflow: (account: string, amount: number, to_account?: string, ts_minutes?: number) =>
    call<OutflowResult>("/v3/outflow", { account, amount, to_account, ts_minutes }),
  kyc: (account: string, result: "pass" | "fail") => call<AccountStatus>("/v3/kyc", { account, result }),
  advance: (minutes: number) => call<{ now_minutes: number }>("/v3/advance", { minutes }),
  network: () => call<NetworkState>("/v3/network"),
  results: () => call<Results>("/v3/results"),
  resetGuard: () => call<{ status: string }>("/v3/reset", {}),
}
