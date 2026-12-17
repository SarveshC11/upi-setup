"""Request and response models for the decision service."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_validator

Network = Literal["home", "mobile", "public"]
Tier = Literal["0", "W", "1", "2", "3"]


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Payment(_In):
    """One payment, A3 fields without the labels (kind, attack_type) and without u."""

    amount: float = Field(gt=0, description="rupees")
    median: float = Field(gt=0, description="the user's usual payment in rupees")
    network: Network
    new_device: StrictBool
    new_payee: StrictBool
    velocity: StrictBool
    sim_change: StrictBool
    remote: StrictBool
    far_location: StrictBool
    fri: StrictInt = Field(ge=0, le=3)

    def to_record(self) -> dict:
        d = self.model_dump()
        d["ratio"] = self.amount / self.median
        return d


class SignalPoints(BaseModel):
    signal: str
    points: int


class ScoreResponse(BaseModel):
    score: int
    raw_total: int
    tier: Tier
    tier_name: str
    breakdown: list[SignalPoints]
    thresholds: list[int]
    policy_version: str


class BatchRequest(_In):
    payments: list[Payment] = Field(min_length=1)


class BatchResponse(BaseModel):
    results: list[ScoreResponse]
    policy_version: str


class MLChallengerResponse(BaseModel):
    attack_probability: float = Field(ge=0, le=1)
    risk_score: int = Field(ge=0, le=100)
    recommended_tier: Tier
    tier_name: str
    model_version: str


class CompareResponse(BaseModel):
    engine: ScoreResponse
    baselines: dict[str, Tier]
    tier_names: dict[str, str]
    ml: MLChallengerResponse | None = None


class PolicyView(BaseModel):
    weights: dict[str, int]
    base_thresholds: list[int]
    thresholds: list[int]
    shift: int
    score_cap: int
    policy_version: str
    strictness_range: list[int]


class PolicyUpdate(_In):
    """Partial update. Unknown weight names and out-of-range values are rejected."""

    weights: dict[str, StrictInt] | None = None
    shift: StrictInt | None = Field(default=None, ge=-100, le=100)
    thresholds: list[StrictInt] | None = None
    reset: StrictBool = False

    @model_validator(mode="after")
    def _not_empty(self) -> PolicyUpdate:
        if not self.reset and self.weights is None and self.shift is None \
                and self.thresholds is None:
            raise ValueError("give at least one of: weights, shift, thresholds, reset")
        return self


class SimulateRequest(_In):
    seed: StrictInt = 7
    n_users: StrictInt = Field(default=200, gt=0)
    payments_per_user: StrictInt = Field(default=30, gt=0)
    attacks_per_type: StrictInt = Field(default=100, gt=0)
    evasive: StrictBool = False
    shift_start: StrictInt = -30
    shift_stop: StrictInt = 60
    shift_step: StrictInt = Field(default=3, gt=0)

    @model_validator(mode="after")
    def _range(self) -> SimulateRequest:
        if self.shift_start > self.shift_stop:
            raise ValueError("shift_start must not exceed shift_stop")
        if (self.shift_stop - self.shift_start) // self.shift_step > 200:
            raise ValueError("too many sweep points (max 200)")
        return self


class CurvePoint(BaseModel):
    shift: int
    friction: float
    prevented_pct: float
    extra: float


class BaselinePoint(BaseModel):
    name: str
    friction: float
    prevented_pct: float
    extra: float


class SimulateResponse(BaseModel):
    curve: list[CurvePoint]
    baselines: list[BaselinePoint]
    current: CurvePoint
    n_legit: int
    n_attacks: int
    seed: int
    evasive: bool
    policy_version: str
    elapsed_ms: float


class HealthResponse(BaseModel):
    status: str
    policy_version: str
    config_fingerprint: str


# ---------------------------------------------------------------- v3: one decision per payment
StartedFrom = Literal["manual", "qr", "link"]


class PaymentV3(_In):
    """One payment with the v2 signals. Defaults describe an ordinary, low-risk situation."""

    amount: float = Field(gt=0, description="rupees")
    median: float = Field(gt=0, description="the payer's usual payment in rupees")
    network: Network = "home"
    new_payee: StrictBool = False
    fri: StrictInt = Field(default=0, ge=0, le=3, description="DoT fraud-risk level of payee")
    hour: float = Field(default=14.0, ge=0, lt=24)
    hours_since_sim_change: float = Field(default=720.0, ge=0, le=720)
    hours_since_device_change: float = Field(default=720.0, ge=0, le=720)
    txns_last_hour: StrictInt = Field(default=0, ge=0, le=100)
    payee_age_days: float = Field(default=900.0, ge=0, le=20000)
    account_age_days: float = Field(default=1200.0, ge=0, le=20000)
    is_collect: StrictBool = False
    on_call: StrictBool = False
    remote: StrictBool = False
    rooted: StrictBool = False
    failed_pin_24h: StrictInt = Field(default=0, ge=0, le=20)
    distance_km: float = Field(default=3.0, ge=0, le=5000)
    started_from: StartedFrom = "manual"


class DecideRequest(_In):
    payment: PaymentV3
    payer_id: str | None = Field(default=None, max_length=64)
    payee_id: str | None = Field(default=None, max_length=64,
                                 description="give it to feed the receiving-account guard")
    ts_minutes: float | None = Field(default=None, ge=0, le=10_000_000,
                                     description="demo clock time; default = now")


class Reason(BaseModel):
    key: str
    label: str
    impact: float
    unit: str
    advice: str


class Action(BaseModel):
    title: str
    steps: list[str]


class AccountStatus(BaseModel):
    account: str
    payments: int
    flagged_payers: int
    guard_score: float
    flagged_share: float
    watched: bool
    status: str = "normal"
    thresholds: dict[str, float] | None = None


class DecideResponse(BaseModel):
    tier: Literal["0", "1", "2", "3"]
    tier_name: str
    decided_by: str
    fallback_reason: str | None
    risk: float | None
    risk_score: int = Field(description="0-100, bands match the tier: 0-24 / 25-49 / 50-74 / 75+")
    score_note: str | None = None
    rules: dict
    reasons: list[Reason]
    evidence: Literal["manipulation", "takeover", "general"]
    action: Action
    manipulation_bit: int
    model_version: str | None
    receiving_account: AccountStatus | None = None


class OutflowRequest(_In):
    account: str = Field(max_length=64)
    amount: float = Field(gt=0)
    to_account: str | None = Field(default=None, max_length=64,
                                   description="where the money goes (enables follow the hop)")
    ts_minutes: float | None = Field(default=None, ge=0, le=10_000_000)


class OutflowResponse(AccountStatus):
    transfer_paused: bool
    pass_through: float
    hold_reason: str | None = None
    held_amount: float = 0.0


class KycRequest(_In):
    account: str = Field(max_length=64)
    result: Literal["pass", "fail"]


class AdvanceRequest(_In):
    minutes: float = Field(gt=0, le=60 * 24 * 30)
