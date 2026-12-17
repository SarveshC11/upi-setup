# Model v2: new data generator and model benchmark

This adds a new synthetic data generator and a benchmark that compares candidate models
fairly. It does **not** change the live service yet; the hybrid decision (model + rules
floor + explanations) is the next step and will use the winner chosen here.

Everything is synthetic. Numbers in `configs/data/v2.yaml` are assumptions for a research
demo, not facts about real UPI traffic.

## Why a new generator

The v1 generator draws every signal independently, inside narrow ranges per attack type.
Any realistic combination it rarely produces (for example a stolen phone sending 180x the
usual amount with a burst of payments) is unseen territory, and the model guesses.

Data v2 changes that:

| Change | Why |
|---|---|
| Rows come from **scenarios** (stories), not independent coin flips | Signals move together as they do in a real incident |
| **Hard genuine cases**: big deposits to new payees, new phones, travel, paying while on a call, night owls | So the model learns what false alarms look like |
| **11 new signals**: hour, hours since SIM change, hours since device change, payments in the last hour, payee account age, payer account age, collect request, on a call, rooted/emulator device, failed PINs in 24 h, distance from usual place | More evidence per payment; these are what fraud teams commonly look at |
| Old flags (new_device, sim_change, velocity, far_location) are **derived** from the raw numbers | The rule engine and the model always see the same payment |
| **Realistic class balance** (attack share 1%, configurable) | Fixed per-type counts made attacks look common |
| **Imperfect detectors** (`coverage`) and **label noise** (unreported fraud) | Real data is messy |
| **Evasive attackers** (10% in normal data; 100% in the stress test) | Tests whether the model only learned easy giveaways |
| Separate **train / validation / test** seeds | Thresholds, calibration and model choice never touch test seeds |
| The hand-added 80/20 "high-value new payee" rows are gone | They patched one corner and distorted the rest |

## Files

| Path | What it does |
|---|---|
| `configs/data/v2.yaml` | All generator numbers: scenarios, attack stories, coverage, noise, seeds |
| `sim/generate_v2.py` | `load_data_config()`, `generate_v2(cfg, seed, evasive=False)`, `split_v1()` |
| `baselines/models_v2.py` | Feature set, monotonic directions, plain-language labels, the candidate models |
| `eval/benchmark_models.py` | Runs the benchmark and writes `results/benchmark_v2/` |
| `tests/test_generate_v2.py`, `tests/test_models_v2.py` | Determinism, derived flags, attack signatures, evasive mode, monotonicity |
| `pyproject.toml` | New optional extra `bench` (LightGBM, XGBoost) |
| `configs/model/risk_v3.yaml` | Which model to save, tier budgets, rules floor, latency budget |
| `baselines/train_risk_model.py` | Trains the chosen model and saves `models/upi-risk-v3.joblib` + `.json` |
| `tests/test_train_risk_model.py` | Saved file contents, tier budgets, config validation |
| `configs/model/receiver_guard.yaml` | Layer 2 settings: what sets the bit, guard thresholds |
| `policy/receiver_guard.py` | The manipulation bit and the receiving-account guard |
| `eval/receiver_guard_eval.py` | Checks layer 2 on validation seeds, writes `results/receiver_guard_v1/` |
| `tests/test_receiver_guard.py` | Guard behaviour on hand-made cases (mules, busy shops, abusers, fading) |
| `configs/model/policy_comparison.yaml`, `eval/policy_comparison.py` | Step 3 policy comparison on test seeds |
| `service/decision_v3.py` | One decision per payment: model, rules backup, reasons, actions, guard memory |
| `frontend/src/components/phone-demo.tsx` | Phone demo and mule demo (built into `service/web/`) |
| `render.yaml`, `Dockerfile`, `docs/DEPLOY_RENDER.md` | Online deployment |

## Run it

macOS / Linux (Terminal):

```bash
python3 -m venv .venv
source .venv/bin/activate            # every new Terminal window
python -m pip install -e ".[dev,ml,bench]"
python -m pytest tests/test_generate_v2.py tests/test_models_v2.py
python -m eval.benchmark_models --out results/benchmark_v2          # full, ~12-20 min
python -m eval.benchmark_models --out results/bench_quick --quick   # smoke test, ~1-2 min
open results/benchmark_v2/report.md
```

If LightGBM fails to import on a Mac, run `brew install libomp`.

Windows (PowerShell): use `py -3.12 -m venv .venv` and `.\.venv\Scripts\Activate.ps1`, and
backslashes in paths; the other commands are the same.

To look at the data in a spreadsheet:

```bash
python -c "from sim.generate_v2 import load_data_config, generate_v2; generate_v2(load_data_config(), 1).to_csv('sample_seed1.csv', index=False)"
```

Outputs in the `--out` folder: `report.md` (start here), `summary.csv`,
`per_type_recall_at_5pct.csv`, `leave_one_type_out.csv`, `hybrid_floor.csv`, `presets.csv`,
`calibration_winner.csv`, `run_info.json` (seeds, versions, git commit, config hash).

## Step 1a changes (scam types and how payments start)

- **New signal `started_from`**: `manual` (picked a contact or typed a UPI ID), `qr` (scanned
  a QR code) or `link` (tapped a payment link). Most honest shop payments start from a QR, so
  the model is not forced to treat QR as risky; a link can only add risk.
- **New scam stories**: `qr_scam` ("scan to receive money"), `fake_care` (fake helpline,
  "pay a fee for your refund") and `phishing_link` (fake KYC / electricity / parcel SMS).
- **`collect` now means a fake *merchant* collect request**: NPCI stopped person-to-person
  collect requests from 1 October 2025.
- **New honest story `bill_link`**: genuine payment links, so links are not fraud-only.
- **Attack categories**: each attack type is `takeover` (SIM swap, stolen phone, replay) or
  `manipulation` (the victim is tricked into paying). The mix is 18% takeover / 82%
  manipulation, following RBI's statement that account takeover is now rare and most fraud is
  authorised push payment. The report shows recall for each category separately.
- Attack share raised from 1% to 1.5% so each of the 8 attack types has enough examples.
- Model features gain `started_qr` and `started_link`; the saved model's
  `feature_schema_version` is now 3, so retrain any saved model file.

## Step 1b changes (who pays whom, and when)

Every row now has `payer_id`, `payee_id` (receiving account), `ring_id` (attacks only, else
-1) and `ts_minutes` (minutes from the start of a simulated `network.days`-day period; its time
of day always matches the `hour` signal). Settings live under `network:` in
`configs/data/v2.yaml`.

- **Honest payments** go to a pool of receiving accounts with Zipf popularity, so some busy
  shops receive many payments a day. This matters later: a counter on receiving accounts must
  not freeze a busy chai stall just because some of its customers paid while on a call.
- **Scam rings**: the victims of each attack type are split into mule accounts (median about 6
  victims each). Each mule is active for 0.5 to 5 days, and a ring burns through 1 to 3 mules
  one after another.
- **One age and one FRI per receiving account**, copied from its first payment, instead of a
  fresh random value per row.
- **Rented old accounts**: 30% of mules get an age of 1 to 8 years. This removes the "young
  receiving account" clue for those rings and is the blind spot that the receiving-account
  counter (later steps) is meant to cover.
- IDs are shuffled, so a `payee_id` says nothing about whether the account is a mule. Code
  must never use `ring_id` or `kind` for decisions; they are labels for evaluation only.

Simplifications to remember: `new_payee` is still drawn per payment rather than from each
payer's own history, and mules only receive scam money (no mixed use).

## Step 1c changes (onward hops, late reporting, abusers)

These are what the later policy simulation needs; none of them are model inputs.

- **Late or no reporting** (`reporting:` in the config). Each scam row gets `reported` and
  `report_delay_hours`. Defaults: takeover victims report 70% of the time within 1 to 72 hours;
  manipulated victims report 40% of the time, 6 hours to 3 weeks later. These are assumptions:
  the policy comparison will test a range. Honest rows are never reported.
- **Onward hops** (`hops:`). `generate_hops(cfg, df, seed)` returns a separate table of
  mule-to-next-account transfers: each scam payment is forwarded 1 to 3 times, 2 to 90 minutes
  apart, losing a few percent each hop, and the last hop is `CASHOUT`. It is separate from the
  payments frame because these transfers are not victim payments and must not train the model.
- **Abusers** (`abuse:`). A small genuine scenario, `abuse_freeze`, makes tiny payments to a
  new payee while on a call. The generator groups them 8 at a time and aims each group at one
  of the 50 busiest honest shops within a 60-minute window. They are labelled genuine (no money
  is stolen); they exist to test that a receiving-account counter cannot be used to freeze an
  innocent shop.
- A test checks that no label column (`kind`, `label`, `attack_type`, `attack_category`,
  `scenario`, `evasive`, `reported`, `report_delay_hours`, `ring_id`, IDs, `u`) is ever a model
  feature.

## Step 2: layer 2, the manipulation bit and the receiving-account guard

Layer 1 (risk model + rules) decides about one payment on the payer's side. Layer 2 decides
about one receiving account across many payments, before any victim has complained.

- **The bit** (`policy/receiver_guard.py: manipulation_bit`): 1 when a manipulation context is
  present (on a call, remote-access app, opened from a link, QR to a new payee, or a collect
  request) AND the risk model's score is at least its step-up threshold. Only this bit would
  travel with the payment; no call logs or app lists.
- **The guard** (`run_guard`): per receiving account, flags from different payers add up to a
  fading score (each counts `min(1, amount / ₹2,000)`, half-life 24 h, forgotten after 7 days;
  one payer counts once). Incoming money is held for 48 h when the score is at least 2, at least
  3 distinct payers are flagged, and they are at least half of the account's recent payers.
  It reads only payer, payee, time and amount, never labels.
- **Settings**: `configs/model/receiver_guard.yaml`. `min_flagged_share` was set to 0.50 on
  validation seeds (0.30 wrongly held one honest account).
- **Check**: `python -m eval.receiver_guard_eval --out results/receiver_guard_v1` (about 30 s).
  Validation seeds only; test seeds are kept for the policy comparison.

Validation results (synthetic): the bit is set on about 93% of manipulation-scam payments,
16% of takeover attacks and 3.8% of ordinary honest payments. The guard holds about 66% of mule
accounts (73% of rented old ones) and 40% of scam money on arrival, after a median of 2 to 3
victims; no honest account and no abuse-targeted shop was held. "On arrival" excludes money the
mule received before the hold; following that money along the hops is step 3.

## Step 2b: a messier world and a real-world guard (v2)

The first guard check was too easy: we had designed both the world and the defence. Step 2b
adds the cases that should trip it up, then redesigns the guard to cope with them.

**New in the simulated world** (`configs/data/v2.yaml`)
- Honest look-alike accounts (`network.lookalike_scenarios`): small online sellers, donation
  drives and landlords. Each gets a burst of new payers over a few days, many on a call or
  paying by QR or link, exactly like a mule.
- Mixed-use mules (`network.mixed_use_mule_share`): 30% of mules are real people's rented
  accounts that also receive ordinary payments.
- Stronger troublemakers (`abuse`): 10 people paying real amounts (₹500 to ₹3,000) to one of
  the 200 busiest shops over 6 hours.
- Honest outgoing payments (`honest_outflows`, `generate_outflows`): keepers (slow, partial),
  sweepers (move the day's takings to savings within hours), fast payers (pay a supplier within
  hours) and bulk transfers (a donation drive passing everything on after days).
- Patient mules (`hops.slow_mule_share`): 20% wait 6 hours to 2 days before the first hop.
- 10 guard-validation periods (`seeds.guard_validation`), with ranges across periods.

**Guard v2** (`run_guard_v2`, settings `outflow_hold` in `configs/model/receiver_guard.yaml`)
1. Pooled manipulation bits only put an account on a quiet **watch** for 72 hours.
2. While watched, an **outgoing** transfer of at least ₹1,000 is **paused** when the account is
   passing money straight through: outgoing in the last 48 hours / incoming in the last 48 hours
   is at least 0.7. With less than ₹1,000 of recent income nothing counts as pass-through.
3. The account holder releases the pause with a quick identity check (assumed 15 minutes for
   honest people). Fresh mule accounts never pass; a rented real person passes 50% of the time
   (an assumption in `simulation_assumptions`).

This mirrors a debit hold, like today's complaint-driven freezes, but starts before anyone
complains, and only bites when money is moving on fast.

**Results** (10 guard-validation periods, synthetic; `results/receiver_guard_v1/report.md`)

| | Guard v1 (hold incoming) | Guard v2 |
|---|---|---|
| Honest look-alike accounts affected per period | about 28 of 47, money frozen 48 h | about 7 of 47, a transfer paused about 15 min |
| Ordinary honest accounts affected | about 0.1 | 0 |
| Scam money that never left the mule | not measured (v1 measures money held on arrival) | about 30% (24 to 36%) |

Guard v2 stops about 45% of the money sent to fresh mule accounts but only about 13 to 15% at
rented or mixed-use accounts, mostly because half of rented account holders are assumed to pass
the identity check. Settings were chosen on these validation periods (flagged share 0.30,
pass-through 0.7); the policy comparison will report on untouched test seeds.

## Step 3: anti-scam policies compared (headline result)

`python -m eval.policy_comparison --out results/policy_comparison` (about 20 s) compares, on the
untouched test seeds, how much scam money each policy stops before it is cashed out, and what
it costs honest people. Assumptions: `configs/model/policy_comparison.yaml` (complaint
processing time, cancel chance during cooling-off, sender-side stop chance by tier) plus
`configs/model/receiver_guard.yaml`. A sensitivity table varies the most uncertain ones.

Results (5 test periods, synthetic):

| Policy | Scam money stopped | Honest cost |
|---|---|---|
| Today: freeze after a complaint | 14% | none up front |
| 4-hour delay on a first payment > Rs 2,000 | 35% | 26 per 1,000 honest payments delayed 4 h |
| 1-hour delay on payments > Rs 10,000 | 29% | 12 per 1,000 delayed 1 h |
| Layer 1 only (risk model at the payer) | 67% | 39 per 1,000 step-up, 11 per 1,000 held/blocked |
| Layer 2 only (receiving-account guard) | 37% | about 7 honest accounts per period, one ~15 min pause (almost all sellers / donations / landlords; 0.4 troublemaker-targeted shops; 0 ordinary) |
| Guard + follow the hop | 38% | same as guard |
| Guard + follow the hop from watch (upper bound for tracing) | 38% | same as guard (downstream honest cost not measured) |
| Guard + follow the hop + complaints | 45% | same as guard |
| Full system (layer 1 + guard + follow + complaints) | 80% | layer 1 step-ups + the guard's pauses |

What the results do and do not show:
- The guard mainly adds protection against manipulation scams (layer 1 alone stops 52% of
  that money, the full system 72%).
- Following the hop adds little (+0.7 points; +1.1 even when tracing starts at the moment the
  account goes on watch). The report's "where was the money" table explains why: of all scam
  rupees, 36% go to mules the guard never recognises, 16% arrived before the watch and were
  already cashed out, 0.6% sat in the next account (all tracing can reach), 4% were still at the
  mule and 44% arrived after the watch. The bottleneck is recognising mules earlier and more
  often, not tracing further. In the simulation every downstream account is a scam account, so
  the honest cost of tracing is not measured.
- Abuse test: about 6 shops per period are targeted by troublemakers; 0.4 meet a ~15 minute
  pause on one outgoing transfer (they keep receiving money). Of about 48 honest look-alike
  accounts, 7 meet such a pause; no ordinary honest account does.
- Chart for slides: `results/policy_comparison/money_stopped.png`.
- The headline depends on assumptions. The sensitivity grid varies report rates, the chance a
  rented mule passes the identity check, the chance a victim cancels during a cooling-off delay,
  and the sender-side stop chances (halved or as configured). Across it the full system stops
  54 to 83% of scam money, against 9 to 14% for today's process and 28 to 41% for the 4-hour
  rule. Halving the sender-side stop chances is what pulls the full system down to 54%.
These numbers come from our simulator and our assumptions, not from real fraud data.

## Steps 4 to 6: the app (one decision, phone demo, Render)

**Backend** (`service/decision_v3.py`, endpoints in `service/api.py`)
- `POST /v3/decide` with `{"payment": {...}, "payer_id": ..., "payee_id": ...}` returns ONE
  decision: tier 0 to 3, who decided (`model`, `rules`, `model + rules floor`,
  `model + rules (unfamiliar input)`), the top 3 reasons with plain-language advice, and an
  action matched to the kind of evidence:
  - manipulation (on a call, screen share, link, QR to a new payee, collect): "this looks like a
    scam", hang up, cooling-off, 1930;
  - takeover (SIM / device change, wrong PINs, rapid payments, far away): "we could not confirm
    it is you", verify by net banking or branch, never a call-back to this phone;
  - step-up skips SMS OTP when the SIM changed recently.
- The rules always run. They decide alone when the model file is missing or invalid, the call
  fails, it is slower than the latency budget (50 ms), and the rules floor (70 points) forces a
  block. Inputs outside the training range make the decision take the stricter of model and
  rules.
- Reasons: for each active signal, how much the model's risk drops if that one signal were
  switched off.
- Layer 2 demo memory: payments sent with a `payee_id` feed the receiving-account guard
  (`run_guard_v2`, the same function evaluated offline). `POST /v3/outflow` tries an onward
  transfer, `GET /v3/account/{id}` shows the guard state, `POST /v3/reset` clears it.
- Tests: `tests/test_api_v3.py`.

**Frontend** (`frontend/src/components/phone-demo.tsx`, built into `service/web/`)
- First tab "Phone demo": pick a story (honest or scam) or set each signal, pay, and see the
  customer's screen for the tier, the reasons with advice, who decided and the manipulation bit.
- Mule demo: three victims pay one rented account by QR while on a call; on the third the
  account goes on watch; "scammer moves the money" is paused, with the message victims receive.
- The old rule-engine tabs remain behind it.

**Render**: see `docs/DEPLOY_RENDER.md` (`render.yaml`, Dockerfile trains the model at build).

## Train and save the chosen model

```bash
python -m baselines.train_risk_model          # about 10 seconds
```

This trains `histgb_monotonic` on the train seeds and writes two files:

- `models/upi-risk-v3.joblib`: the model plus everything the app needs (tier thresholds,
  rules-floor setting, latency budget, the input ranges seen in training).
- `models/upi-risk-v3.json`: the same information without the model, readable by people.

Settings live in `configs/model/risk_v3.yaml`. Tier thresholds are set on the validation
seeds so that at most 5% of honest payments get any check, 1% reach "hold" and 0.2% reach
"block". Change those budgets there, then retrain.

The model file only works with the exact scikit-learn version it was saved with, so train
it on the machine (or in the Docker build) that will serve it rather than copying it around.
Joblib files run code when loaded: only load model files you made yourself.

## How the benchmark is judged

Accuracy is meaningless when 99% of payments are genuine (always saying "genuine" is 99%
accurate), so the benchmark reports:

- **Average precision (PR-AUC)**: how well attacks rank above genuine payments. Main metric.
- **Recall at a friction budget**: the threshold is set on validation so that 1% or 5% of
  genuine payments get an extra check; we then measure what share of attacks is caught.
- **Value caught**: the share of attacked rupees caught at the 5% budget.
- **Evasive stress test**: the same, when every attacker hides what they can.
- **Leave one attack type out**: retrain without one attack type and see how much of that
  never-seen type is still caught.
- **Monotonic violations**: switch one risk signal on (new payee, remote app, SIM change
  2 h ago, +5 payments, +3 failed PINs, 500 km away, ...) and count how often the score
  goes **down**. A model that does this is hard to defend and can be gamed.
- **Latency** for a single payment, and **calibration** of the winner.

### Rules as a floor

The deployed decision will be `final = max(model risk, rules risk)` with a choice of when the
rules may override. `floor from N` means the rules override only when their own score is at
least N points: 0 = always take the higher of the two, 50 = rule tier 2 or 3, 70 = tier 3 only.
The benchmark scores every model with every floor and selects the winner on **validation**
seeds (test seeds are never used for the choice):

1. Only systems that **never lowered the score** when a risk signal was switched on are
   eligible (`monotonic_violation_rate == 0`, all v2 features).
2. Among those, the highest validation average precision wins.

3. Within 0.01 average precision of the best eligible system (a statistical tie), the model
   that needs no extra library wins: `histgb_monotonic` (scikit-learn), then LightGBM, then
   XGBoost. After step 2b the three monotonic models were within 0.006 of each other.

Unconstrained models are slightly more accurate (about 0.02 AP on validation) but can lower
a payment's risk when it becomes more suspicious. In a live demo, or to an attacker, that
looks broken, so we accept the small accuracy cost. The report still names the best system
of any kind and the gap. With the default config the full run picks `histgb_monotonic` with
the rules floor from 70 points. The `--quick` run uses about 160 attack examples, so it can
pick a different (statistically tied) monotonic model; use the full run for decisions.

The rules always run (they take microseconds). If the model is missing, errors, is too slow,
or the input is outside its training range, the rules decide alone.

## Limitations

- The model is trained and tested on data from the same simulator family. Good numbers mean
  "it learned the simulator well", not "it will catch real fraud".
- The v1 rule engine only uses the 10 old signals, so it is at a disadvantage on v2 data.
- The attack stories, the hard genuine cases and the evasive behaviour are our assumptions.
  The leave-one-type-out and evasive results are the honest measure of how far they carry.
