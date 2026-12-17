# UPI Fraud Step-Up Authentication: Full Project Context

**Who this is for:** teammates writing the paper, the report and the slides.
**What it covers:** the whole system as it stands now, every change made in the "v2/v3" rebuild, every number we have, and what is still missing.
**Read first:** every result here comes from **synthetic data** made by our own simulator. These numbers compare designs under stated assumptions. They are **not** real-world fraud rates. Say this in the paper every time a number appears.

---

## 0. The project in one paragraph

A UPI payment app has to decide, in a few milliseconds, whether to let a payment through with just the UPI PIN, ask for one extra check, pause it, or block it. Most UPI fraud today is not someone stealing your phone. It is **someone talking you into paying** (fake customer care, "scan this QR to receive money", screen-sharing scams, fake KYC links). Rules alone catch these badly. We built:

1. **Layer 1 (at the payer):** a machine-learning risk model makes one decision per payment, with the old rule engine **always running as a fallback and a safety floor**. Every decision comes with plain-language reasons and advice.
2. **Layer 2 (at the receiver), the main novelty:** when Layer 1 sees that a payer is probably *being manipulated* (on a call, screen sharing, paying from a link or QR to someone new, approving a collect request) **and** the risk is high enough, it attaches a single **"manipulation bit"** to the payment. The receiving account pools these bits from *different* payers. When enough pile up, the account goes on a quiet **watch**. If it then tries to pass the money straight on (a mule account), that outgoing transfer is **paused** until the account holder passes a **video KYC**. All of this happens **before anyone files a complaint**.
3. **Step 3, the policy comparison:** we measured how much scam money each policy stops, and at what cost to honest users. We compared today's complaint-driven freeze, India's proposed cooling-off delays, our Layer 1 alone, our Layer 2 alone, and the full system.

**Headline (synthetic, test seeds):**

| Policy | Scam money stopped |
|---|---|
| Today | 14% |
| 4-hour cooling-off rule | 35% |
| Full system | **80%** (range 76–85% across test periods; 54–83% across the sensitivity grid) |

---

## 1. Problem and motivation

- UPI handles billions of payments a month, so a decision must take milliseconds and must almost never bother honest people.
- **Two kinds of fraud** (our own split, used everywhere in the code):
  - **Takeover**: someone else is using the account (SIM swap, stolen phone, replayed credentials). The rightful owner is *not* the one paying.
  - **Manipulation** (authorised push payment, "APP" fraud): the real owner pays, but because a scammer is steering them. Device and PIN checks don't help, because it *is* the real person on their real phone.
- The public reports we read during research (RBI, NPCI) say manipulation-type fraud is now the main problem, and that device-binding plus PIN has made classic takeover much rarer. **Team: re-check and cite the exact RBI/NPCI documents before putting this claim in the paper.**
- Today, scam money is frozen only **after the victim complains** (1930 helpline / cybercrime.gov.in → CFCFRMS → bank puts a lien). Mule rings move money through several accounts and cash out within hours, so most of it is gone before the freeze lands.
- Two other points from research:
  - India has discussed **cooling-off delays** (for example, a 4-hour delay on a first large payment). These delay *everyone's* payments.
  - The **Rajasthan High Court** criticised blanket account freezes. Any design that freezes accounts must be narrow, short and reversible. This is why our Layer 2 pauses one outgoing transfer, not the whole account, and releases it on KYC.

---

## 2. System architecture

```
 Payer's phone (UPI app)                     Bank / switch side
 ───────────────────────                     ───────────────────────────────────────────
 payment + context signals ──► LAYER 1 ──► tier 0/1/2/3 + reasons + advice ──► payer's screen
                                   │
                                   └─ manipulation bit (1 bit, nothing else leaves the phone)
                                           │
                                           ▼
                                LAYER 2: receiving-account guard
                                 pool bits from distinct payers ──► WATCH
                                 watched + money passing straight through ──► PAUSE transfer
                                 follow the hop: hold money already passed on (traced amount)
                                 video KYC: pass → release, fail → stays paused + cyber-cell case
```

### 2.1 Layer 1: one decision per payment (`service/decision_v3.py`, `DecisionEngine.decide`)

Steps, in order, for every payment:

1. **The rule engine always runs** (`policy/engine.py`). It's microseconds of work and cannot fail. It gives a rules score of 0–100 and a rules tier (thresholds 20 / 50 / 70).
2. **The ML risk model scores the payment.** The rules decide alone if:
   - the model file is missing, invalid, or saved with a different scikit-learn version;
   - the model call throws an error;
   - the call is slower than the latency budget (50 ms by default; 250 ms on Render's free plan through `UPI_MODEL_LATENCY_MS`).
3. **Unfamiliar input:** if two or more features are outside the range seen in training (1st–99th percentile), the stricter of the model tier and the rules tier is used.
4. **Rules floor:** if the rules score is at least 70, the tier is at least 3, whatever the model says. This is the "rules as a safety net every time" requirement.
5. **Tier from the model:** risk is compared with three thresholds set on validation data from honest-payment budgets:
   - tier 1 for the riskiest 5% of honest payments;
   - tier 2 for the riskiest 1%;
   - tier 3 for the riskiest 0.2%.

   Current saved values: 0.0159 / 0.122 / 0.399.
6. **Reasons (explainability):** for each risk signal that is on, we switch just that signal off and re-score. The drop in risk is that signal's "impact". The top 3 are shown, each with **advice** ("Hang up first. Banks never ask you to pay to verify"). When the rules decided, the reasons come from the rule points, each with its own advice.
7. **Evidence kind:** each decision is marked *manipulation*, *takeover* or *general*, from which kind of reason carries more impact.
8. **Action, which depends on tier AND evidence kind:**

   | Tier | What happens |
   |---|---|
   | 0 | UPI PIN only. |
   | 1 | Fingerprint or face. If the SIM changed in the last 72 h, the SMS OTP is skipped, because an OTP goes to the swapped SIM. |
   | 2 | Pause for a few minutes with a warning; a copy goes to email and other devices. |
   | 3, manipulation | "This looks like a scam": hang up, close screen share, retry later, and call 1930 if you already paid. |
   | 3, takeover | "We could not confirm it is you": verify through net banking on another device or at the branch, with **no call-back to this phone**, because the phone may be the stolen one. |

9. **0–100 risk score shown to people (new in the redesign):** the model's raw output is not a fraud probability, and its tier cut-offs are small numbers. Showing "risk 2%" next to "blocked" looked broken. Every decision now also returns `risk_score`, mapped piecewise so that:

   | Score | Tier |
   |---|---|
   | 0–24 | approve |
   | 25–49 | extra check |
   | 50–74 | hold |
   | 75–100 | block |

   Crossing tier threshold k lands exactly on 25×k, and the scale is linear inside each band. When the rules floor or an unfamiliar input raises the tier, the score moves to the bottom of the new band, and `score_note` says why. The number on screen and the decision now always agree.

### 2.2 The manipulation bit (`policy/receiver_guard.py`, `manipulation_bit`)

`bit = 1` when **both** hold:
- a manipulation **context** is present: on a call, a remote-access or screen-sharing app running, payment opened from a link, a QR that pays a new payee, or approving a collect request; **and**
- the model's risk is at least the tier-1 threshold.

**Only this one bit leaves the payer's side.** No call logs, app lists or screen contents. That keeps it privacy-friendly, which matters for the paper.

How often the bit is set (guard-validation periods):

| Group | Bit set |
|---|---|
| Ordinary honest payments | 3.3% |
| Honest look-alikes (marketplace sellers, donations, landlords) | 57% |
| Manipulation attacks | 92% |
| Takeover attacks | 21% (expected: a thief isn't "being talked into" anything) |

### 2.3 Layer 2: the receiving-account guard v2 (`run_guard_v2`)

Config: `configs/model/receiver_guard.yaml`.

- **Pooling:**
  - Each flagged payment weighs `min(1, amount / ₹2,000)`, so a ₹200 payment counts 0.1. This stops troublemakers from cheaply framing a shop.
  - Per payer, only their strongest recent flag counts.
  - Flags fade with a 24 h half-life and are forgotten after 7 days.
- **Watch** starts when all three hold:
  - pooled score ≥ 2.0;
  - at least 3 distinct flagged payers;
  - flagged payers / all distinct payers ≥ 30%.

  The share condition protects busy honest shops, where a few flagged customers among hundreds never reach 30%. Watch is **silent**: the account holder notices nothing. It lasts 72 h and is extended by new trips.
- **Pause:** while an account is watched, an outgoing transfer of at least ₹1,000 is paused if **pass-through** (outgoing ÷ incoming over the last 48 h, including this transfer) is at least 0.7. With less than ₹1,000 of recent income, pass-through counts as 0, so spending old savings is never treated as moving money through.
- **Release:** a video KYC. In the simulation:
  - honest holders pass and are delayed about 15 min;
  - fake or freshly opened mule accounts never pass;
  - rented real-person accounts pass 50% of the time.
- **Why v2 and not v1:** v1 held *all incoming* money once tripped. It caught more (46% of scam money held) but held **28 of 47** honest look-alike accounts per period. v2 holds about 7 of 47 and **0 ordinary accounts**.

### 2.4 Follow the hop

When a mule's transfer is stopped, money it already passed on in the last 48 h is traced to the next account, and that account's transfers are held **up to the traced amount only**, for review.

In the live demo (new), this is implemented in `DecisionEngine.network()` together with the KYC overlay:
- passing KYC releases that account's paused transfers and clears it for the watch period;
- failing keeps transfers ≥ ₹1,000 paused for the cyber-cell case, and also triggers tracing.

### 2.5 Victim notification and reporting

When a payment is blocked as a likely scam, the demo shows:
- the reasons and advice;
- a ready-filled complaint text for 1930 / cybercrime.gov.in: amount, time, the receiving UPI ID, what happened, and (in the dashboard) the bank's note that the account was flagged, with a copy button. The person adds their own name and transaction ID, and nothing is filed automatically;
- `tel:1930` and cybercrime.gov.in links.

The idea links to the UK's Pay.UK Enhanced Fraud Data idea: share signals early, before a complaint. In our system the "early signal" is the manipulation bit.

---

## 3. Synthetic data v2 (`sim/generate_v2.py`, `configs/data/v2.yaml`)

All assumptions live in the YAML. Nothing is hard-coded.

- **Honest scenarios**, with their weights:

  | Scenario | Weight | What it is |
  |---|---|---|
  | everyday | 78% | shop QR, chai, recharge |
  | known_big | 4% | rent, EMI to a known payee |
  | new_big | 1.5% | **hard case:** deposit, hospital |
  | new_phone | 2% | **hard case** |
  | travel | 3% | **hard case** |
  | bursty | 3% | shopping trip, splitting a bill |
  | merchant_collect | 3% | approving a known merchant's collect request |
  | bill_link | 1% | **hard case:** genuine payment link |
  | on_call_family | 1% | **hard case** |
  | night_owl | 2.5% | late-night genuine payments |

  - **Look-alikes** that resemble scams but are honest: `marketplace_buyer` (paying an OLX-style seller while on a call), `donation` (shared link), `deposit_payer` (new landlord, on a call).
  - `abuse_freeze`: troublemakers paying a shop while pretending to be on a call, to try to get the shop frozen.
- **Attacks**, 1.5% of rows, 8 types:
  - takeover: `simswap`, `stolen`, `replay`;
  - manipulation: `screenshare`, `collect` (fake merchant collect; P2P collect ended Oct 2025), `qr_scam`, `fake_care`, `phishing_link`.
- **Realism added in "step 2b"**, after we noticed results were too perfect:
  - label noise in training labels;
  - **coverage gaps** (a true event is sometimes invisible to the system);
  - an **evasive mode** (attackers hide signals);
  - hard cases;
  - reporting delays (takeover: 70% reported within 1–72 h; manipulation: 40% reported within 6 h to 3 weeks).
- **Network:**
  - every payment has `payer_id`, `payee_id`, `ring_id` and `ts_minutes`;
  - mule accounts can be young, **rented old accounts (30%)** or **mixed-use (30%)**, meaning they also have honest traffic;
  - hops between mules (`generate_hops`), including 20% slow mules that wait up to 2 days;
  - honest outflow profiles (keeper / sweeper / fast_payer / bulk_transfer) so honest pass-through exists.
- **Seeds:**

  | Split | Seeds |
  |---|---|
  | Train | 1–5 |
  | Validation | 11–12 |
  | Guard validation | 11–20 |
  | **Test** | **101–105**, never used for training or tuning |

- **Rows:** train 304,570; validation 121,828; test 304,570.

---

## 4. The risk model (`baselines/models_v2.py`, `baselines/train_risk_model.py`)

- **21 features:**
  - log amount ratio, log amount;
  - network not-home, network public;
  - new payee, DoT FRI level of the payee;
  - payments in the last hour, failed PINs in 24 h;
  - log hours since SIM change, log hours since device change;
  - remote-access app, on a call, collect request, rooted phone;
  - log distance, log payee age, log account age;
  - hour (sin/cos);
  - started from QR, started from a link.
- **Chosen model: HistGradientBoosting with monotonic constraints** (`histgb_monotonic`). Monotonic means **switching a risk signal on can never lower the score**. A live demo or an attacker could otherwise expose a "turning on screen share made it safer" bug. QR start and the hour features have no forced direction.
- **Benchmark** (`eval/benchmark_models.py`): 10 candidates, compared on:
  - average precision;
  - recall at a 1% and 5% honest budget;
  - an evasive test;
  - leave-one-attack-type-out;
  - monotonic violation rate and decision-lost rate;
  - latency;
  - rules-floor variants.

  **Winner rule:** only never-lowers-risk models are eligible. Within 0.01 average precision, prefer the one that needs no extra library, which is HistGB.

**Test seed results:**

| Model | Avg precision (normal) | Avg precision (evasive) | Recall @5% budget | Takeover recall | Manipulation recall |
|---|---|---|---|---|---|
| **histgb_monotonic (chosen)** | **0.827** | 0.256 | 0.965 | 0.990 | 0.959 |
| histgb (unconstrained) | 0.866 | 0.350 | 0.980 | 0.987 | 0.978 |
| logistic regression | 0.715 | 0.227 | 0.913 | 0.978 | 0.899 |
| isolation forest | 0.518 | 0.092 | 0.770 | 0.968 | 0.726 |
| **old rules (v1)** | **0.381** | 0.107 | 0.637 | 0.971 | **0.563** |

- **Cost of monotonicity:** about 0.04 average precision. We pay it for safety and explainability, and should say so openly.
- **Weakest spot:** leave-one-type-out recall on `qr_scam` is only about 0.52. Other unseen types score 0.85–0.99. Evasive attacks drop average precision to about 0.26.
- **Saved model:** validation attacks with any check 96.2%, blocked 70.1%.
- **Latency:** decision median about 39 ms and p95 about 49 ms under heavy CPU stress; model call max 25 ms; 0/100 rule fallbacks.

---

## 5. Step 3: policy comparison (`eval/policy_comparison.py`)

Config: `configs/model/policy_comparison.yaml`. Metric: **share of scam rupees that never reached a cash-out**, averaged over the 5 test periods. Every policy keeps today's complaint process, so each row shows what that policy *adds*.

| Policy | Scam money stopped (range) | Takeover | Manipulation | Honest cost |
|---|---|---|---|---|
| Today: freeze after complaint | **13.6%** (7.0–19.2) | 22.2% | 8.7% | none before a complaint |
| 4-h delay, first payment > ₹2,000 | **34.7%** (28.9–42.8) | 63.7% | 19.0% | 26 per 1,000 honest payments delayed 4 h |
| RBI-style 1-h delay > ₹10,000 | **29.4%** (24.6–38.2) | 57.4% | 14.2% | 12 per 1,000 delayed 1 h |
| Layer 1 only (sender model) | **66.8%** (63.1–71.6) | 95.2% | 51.6% | 39 per 1,000 step-up; 11 per 1,000 held or blocked |
| Layer 2 only (guard) | **37.1%** (31.2–49.4) | 28.6% | 41.3% | about 7 honest accounts per period had one transfer paused about 15 min, almost all look-alikes; ordinary 0 |
| Guard + follow the hop | 37.9% | | | same |
| Guard + follow from watch (upper bound) | 38.3% | | | same |
| Guard + follow + complaints | 44.9% | | | same |
| **Full system** | **80.3%** (76.0–85.3) | 95.2% | 72.3% | Layer 1 + Layer 2 costs |

**Sensitivity** (`sensitivity.csv`): we varied reporting rate ×0.5/×1, rented-mule KYC pass 0.25/0.5/0.75, victim cancel probability during a cooling-off delay 0.05/0.15/0.3, and sender stop probability ×0.5/×1. Results:
- full system: 54–83%;
- today: 9–14%;
- 4-hour rule: never above 41%.

**The ranking never changes.**

**Where the money was when the guard first watched a mule:**

| Where | Share of scam rupees |
|---|---|
| Mule never went on watch | 36% |
| Already cashed out | 16% |
| In the next account (what tracing can reach) | 0.6% |
| Still at the mule | 4% |
| Arrived after watch | 44% |

The honest lesson: **following the hop adds little**. The bottleneck is recognising mules *earlier and more often*, not tracing further. Put this in the paper; experts will respect it.

**Abuse test:** of 6 shops targeted per period by fake "on a call" payments, 0.4 met a pause (about 15 min on one transfer, released by KYC). The shop keeps receiving money.

Chart: `results/policy_comparison/money_stopped.png`.

---

## 6. Novelty: what we claim and how to phrase it

**Claim, phrased "to our knowledge":** real-time, **pre-complaint** pooling of **payer-side manipulation signals** onto the **receiving account**, so a mule can be recognised from *several different victims being coached* before any of them complains. Together with an open, reproducible comparison of this against India's proposed cooling-off rules, with the honest cost measured.

What already exists (cite these as related work, and don't claim them):

| What | Examples |
|---|---|
| Sender-side risk scoring | every bank, NPCI's FRM |
| Mule detection from transaction graphs | RBI Innovation Hub's MuleHunter.AI |
| DoT's Financial Fraud Risk Indicator for phone numbers | FRI |
| Call or screen-share detection on the payer's phone | DeepID SDK (call-based hold), Fingerprint, Outseer, ASEE |
| SIM-swap check APIs | GSMA / CAMARA SIM Swap |
| Post-complaint freezes | India's CFCFRMS / 1930 lien process |
| UK data sharing | Pay.UK Enhanced Fraud Data / EDEx |
| Authentication rules | RBI's 2025 authentication directions (risk-based extra checks) |

**What is different in ours:** the *receiver* side uses *coaching signals from many independent payers* as evidence. It does this *before* complaints, with a *narrow* response: one transfer paused and released by KYC, not a blanket freeze. **Team: do a final literature search before submission; "to our knowledge" must stay in the wording.**

---

## 7. The demo app

Backend: FastAPI (`service/api.py`). Frontend: React + TypeScript + Vite + Tailwind, built into `service/web/` and served at `/ui/`. Deployable on Render (`render.yaml`, Dockerfile; free plan).

**Tab 1: the UPI app** (for phones):
- A Google Pay-style layout: home, pay a contact or scan a QR, amount, UPI PIN, then the real decision screen:
  - success;
  - fingerprint check;
  - hold with a real countdown;
  - blocked with reasons, advice and the ready-filled 1930 complaint.
- "On a call" and "screen sharing" show in the status bar.
- A story picker sets up each scenario: next to the phone on a laptop, and a yellow "Story" tab on the screen edge on a phone. Link and collect stories arrive as a notification you tap.
- On a phone it fills the whole screen and can be added to the home screen. On a laptop it shows inside a phone frame.
- You can also pay anyone else in the app (Mom, a shop…) with any amount. The phone's situation (on a call, screen sharing, new SIM) applies to every payment, and the decision comes from the live service.
- Its own name and logo ("SafePay"), not Google Pay's, so a public demo link cannot be mistaken for a real app.

**Tab 2: the admin dashboard** (laptop-sized):
- Story controls; the 0–100 risk score gauge; rules score; who decided; reasons; the manipulation bit.
- A **live network animation**: 6–7 victim phones pay a mule account; "+1" appears for each manipulation bit; the counter fills; the account goes on watch; a lock closes when it tries to pass money on; money that escaped hops to further attacker accounts and gets traced and held; video-KYC buttons; a small-business story that shows an honest seller is *not* locked.
- The Step 3 results chart, plus "where the money was".

The four dashboard stories:

| Story | What it shows |
|---|---|
| Scam ring with a rented mule account | Six victims, different scams, one 5-year-old rented account. Layer 1 only asks most of them for a fingerprint (it really is them), and blocks the ₹45,000 screen-share one. After the 3rd bit the mule is on watch. The ₹4,500 it passed on early is traced and held at attacker phone B, its ₹9,000 transfer is locked, victims get alerts, and video KYC fails. Extra buttons add live victims and transfers. |
| Busy small business (honest) | 26 customers, 3 on a call (bits). Score and payer count reach the limits, but the share is only 12% (< 30%), so the shop is never watched and its ₹9,000 to the wholesaler goes through. |
| Honest online seller (look-alike) | Buyers pay deposits while on calls. She is watched and one transfer is paused, then video KYC releases it. This is the honest cost. |
| Troublemakers frame a shop | ₹100 "on a call" payments get no bit (low risk, weight 0.05), so the shop is never watched. |

**New API endpoints for this:**

| Endpoint | What it does |
|---|---|
| `POST /v3/decide` | Now also returns `risk_score` (0–100, tier-aligned) and `score_note`; accepts optional `ts_minutes`. |
| `POST /v3/outflow` | Accepts `to_account` (for follow-the-hop) and `ts_minutes`; returns `hold_reason`, `held_amount`. |
| `POST /v3/kyc` | `{account, result: pass\|fail}`. |
| `POST /v3/advance` | `{minutes}`: demo clock jump ("2 hours later"). |
| `GET /v3/network` | Accounts with status (normal / watched / paused / traced / kyc_cleared / kyc_failed), payments with bit and tier, transfers with pause, trace and release. |
| `GET /v3/results` | The Step 3 table for the dashboard chart. |
| `GET /v3/info` | Now includes tier bands and guard settings. |
| `POST /v3/reset` | Clears demo memory and the clock. |

Older endpoints (`/score`, `/simulate`, `/compare`, `/policy`) still work. The old rules-only tabs are kept in the code but removed from the main menu.

---

## 8. Limitations: say these openly

1. **Synthetic data only.** No real UPI data. Every number depends on our assumptions, which are listed in the YAML configs and in `docs/assumptions.md`.
2. **The manipulation bit is trusted from the browser in the demo.** In reality the payer's bank app would compute and sign it, and the switch would carry it. No bank or NPCI message format supports this today.
3. **Fingerprint (WebAuthn) is not really built.** The tier-1 fingerprint screen is simulated. The hold countdown is real but 30 s for the demo (a real app would hold for a few minutes).
4. **Video KYC is simulated** (pass/fail button and assumed pass rates).
5. Tracing's honest cost is unmeasured, because in the simulation every downstream account belongs to the ring.
6. **Monotonic model costs about 0.04 average precision.** `qr_scam` generalises poorly when unseen (0.52). Evasive attacks cut average precision to about 0.26.
7. The adaptive attacker (`sim/attacker.py`) has not yet been run against v2. Threat-aware step-up is not evaluated as a policy.
8. `new_payee` is random per payment, not tracked per payer–payee pair.
9. The rules floor is fixed at 70 points.
10. Docker build, Render deployment and GitHub CI have not been run end-to-end yet. Local tests: 200 passed; ruff, eslint and TypeScript clean.
11. `models/upi-ml-v2.joblib` (old, broken) is still in the repo; `PROJECT_HANDBOOK.md` is not updated.
12. Payments made in the phone app (tab 1) are not fed into the dashboard's network: a payment the user cancels during a hold would otherwise be counted as delivered. The dashboard uses its own scripted stories plus manual buttons.
13. In the live demo, a payment blocked by Layer 1 (tier 3) moves no money and is not fed to the guard. The offline Step 3 evaluation handles stopped payments in its own way (see `eval/policy_comparison.py`).

---

## 9. Repository map (new and changed files)

| Area | File | Purpose |
|---|---|---|
| Data | `configs/data/v2.yaml`, `sim/generate_v2.py` | scenario-based synthetic world, network, hops, outflows |
| Model | `baselines/models_v2.py`, `baselines/train_risk_model.py`, `configs/model/risk_v3.yaml` | features, candidates, training, tier thresholds |
| Benchmark | `eval/benchmark_models.py` → `results/benchmark_v2/` | model comparison |
| Layer 2 | `policy/receiver_guard.py`, `configs/model/receiver_guard.yaml` | manipulation bit, guard v1/v2 |
| Layer 2 eval | `eval/receiver_guard_eval.py` → `results/receiver_guard_v1/` | bit rates, guard v1 vs v2, settings grid |
| Step 3 | `eval/policy_comparison.py`, `configs/model/policy_comparison.yaml` → `results/policy_comparison/` | policy table, sensitivity, chart |
| Service | `service/decision_v3.py`, `service/api.py`, `service/schemas.py` | live decision engine and API |
| Frontend | `frontend/src/...` → `service/web/` | demo app and dashboard |
| Deploy | `Dockerfile`, `render.yaml`, `docs/DEPLOY_RENDER.md` | Render deployment |
| Tests | `tests/test_generate_v2.py`, `test_models_v2.py`, `test_train_risk_model.py`, `test_receiver_guard.py`, `test_policy_comparison.py`, `test_api_v3.py`, `test_api_v3_network.py` | |
| Docs | `docs/MODEL_V2.md` | step-by-step build notes (early sections are partly outdated) |

## 10. How to reproduce (Mac)

```bash
cd ~/upi-setup
source .venv/bin/activate
python -m pip install -e ".[ml,dev]"
python -m pytest                                   # all tests
python -m baselines.train_risk_model              # trains models/upi-risk-v3.joblib
python -m eval.benchmark_models                   # model benchmark  -> results/benchmark_v2/
python -m eval.receiver_guard_eval                # layer 2 check    -> results/receiver_guard_v1/
python -m eval.policy_comparison                  # step 3           -> results/policy_comparison/
python -m uvicorn service.api:app --port 8000     # open http://localhost:8000/ui/
```

(The benchmark and policy comparison take several minutes each.)

## 11. Suggested paper outline

1. Introduction: UPI scale; shift from takeover to manipulation fraud; complaint-driven freezes are too late.
2. Related work: section 6 list.
3. Threat model: takeover vs manipulation; mule types (young, rented, mixed-use); troublemakers trying to frame shops.
4. System design: Layer 1 (model, rules floor, fallbacks, explanations, tier- and evidence-aware actions); manipulation bit; Layer 2 guard v2; follow the hop; KYC release.
5. Synthetic world: scenarios, hard cases, look-alikes, noise, coverage gaps, evasive mode, seeds.
6. Results: model benchmark (section 4), Layer 2 v1 vs v2 (section 2.3), Step 3 policy table plus sensitivity plus "where was the money" (section 5).
7. Honest-user cost and abuse resistance.
8. Limitations and deployment path: signed bit, NPCI message field, real KYC, real data pilot.
9. Conclusion.
