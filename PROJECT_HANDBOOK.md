# UPI Step-up Authentication Demo - Project Handbook

This document is a practical handover guide for a developer or an AI coding assistant
working on this repository. It describes the current implementation, how to install and run
it, where behavior lives, how the simulator and classifiers work, how to validate changes,
and which limitations must not be overlooked.

The project is an educational/research prototype. Its payments, labels, attack patterns,
costs, probabilities, and performance results are synthetic assumptions. It is not connected
to UPI, a bank, a payment network, or production fraud data. Do not present its results as
real-world fraud rates or deploy it to make real payment decisions.

## 1. Project at a glance

The system has four connected parts:

1. **Synthetic data simulator** creates genuine and attack payment rows from a YAML config.
2. **Rule-based policy engine** adds risk points for observed payment signals and maps the
   total to an authentication tier.
3. **Evaluation and ML tools** compare the engine and simple baselines on repeatable,
   generated data. The supervised model is an optional challenger.
4. **FastAPI service and React dashboard** accept a payment, return engine/baseline/model
   results, and provide simulation and policy controls.

The rule engine remains the authoritative decision in the application. The ML model is
displayed as a recommendation only; it does not override the engine.

### Main request/data flow

```text
configs/default.yaml
        |
        +--> common/config.py validates config
        |
        +--> sim/generate.py + sim/attacks.py --> genuine/attack data
        |                                          |
        |                                          +--> eval/metrics.py and eval/run_experiment.py
        |                                          +--> baselines/ml_baseline.py (training)
        |
        +--> service/api.py loads config and optional trusted joblib model
                                                   |
Browser React app --> POST /compare --------------+
                                                   +--> policy.engine (engine result)
                                                   +--> baselines.simple (baseline tiers)
                                                   +--> optional MLScorer (challenger result)
```

In the interactive dashboard, scoring a payment calls `POST /compare`; the simulation tab
calls `POST /simulate`. The endpoint `/score` returns only the rule-engine response.

## 2. Software and dependencies

### Python backend and tools

- Python **3.11 or newer** is required by `pyproject.toml`.
- The package uses setuptools and is installed with `pip install -e ...`.
- Runtime dependencies include NumPy, pandas, matplotlib, PyYAML, Pydantic, FastAPI, and
  Uvicorn.
- Development extras include pytest, Ruff, and httpx.
- The optional `ml` extra includes scikit-learn and CMA-ES (`cma`).
- CI currently tests Python 3.11 and 3.12. The repository supports Python >=3.11, but a
  specific newer version should be tested before it is treated as certified.

### Frontend

- Node.js and npm are needed only to develop/build the UI.
- The UI uses React, TypeScript, Vite, Tailwind CSS, shadcn/Radix components, Recharts, and
  Motion.
- The npm dependency lockfile is `frontend/package-lock.json`; use `npm ci` for a reproducible
  install.
- The compiled frontend lives in `service/web/` and is served by FastAPI. Normal use of the
  prebuilt app does not require Node.

### Optional tools

- Docker builds and runs the API and its committed static frontend.
- GitHub Actions runs Python lint/tests, frontend lint/typecheck/build, and a Docker smoke
  test.
- Google Colab can be used to train the optional supervised model. The saved model must use
  the same scikit-learn version as the service environment.

No secrets, credentials, or real transaction data are needed for the demo.

## 3. Repository map

| Path | Responsibility |
|---|---|
| `common/config.py` | Typed Pydantic config models, YAML loading, `extends`, validation, overrides, and shared signal/tier constants. |
| `configs/default.yaml` | Source of truth for simulator parameters, attack assumptions, scoring weights, thresholds, costs, ML augmentation, API limits, and displayed tier names. |
| `configs/calibrated.yaml`, `configs/calibrated_plain.yaml` | Example policy-calibration outputs extending the default config. |
| `sim/generate.py` | Creates complete genuine and attack dataframes for a seed. |
| `sim/attacks.py` | Attack-type parameters, immutable attack signals, frame construction, and attack generation. |
| `sim/rng.py` | Main and salted independent deterministic NumPy RNG streams. |
| `sim/attacker.py` | Search-based learned attacker, attack parameter optimization, and held-out attack-type evaluation. |
| `policy/engine.py` | Signal activation, additive/capped points, tier conversion, and vectorized engine factory. |
| `policy/calibrate.py` | Multi-objective search for policy weights and thresholds. |
| `baselines/simple.py` | PIN-only, always-step-up, amount, and payee-risk baselines. |
| `baselines/ml_baseline.py` | Feature extraction, HistGradientBoosting classifier, training augmentation, scoring, and ML policy adapter. |
| `baselines/__init__.py` | Baseline registry/factory used by the API and evaluation code. |
| `eval/metrics.py` | Shared per-policy evaluation and threshold sweep calculations. |
| `eval/run_experiment.py` | Full/quick experiment CLI; writes summaries, per-type results, sweeps, sensitivity outputs, plots, and run metadata. |
| `eval/plots.py` | Experiment charts. |
| `service/schemas.py` | Pydantic request/response types and input validation. |
| `service/api.py` | FastAPI app, routes, live policy state, optional model loading, static UI hosting. |
| `service/decision_log.py` | Append-only JSON Lines rule-engine decision log. |
| `service/web/` | Built production React app served under `/ui/`. |
| `frontend/src/App.tsx` | Dashboard tabs, API calls, and application state. |
| `frontend/src/lib/api.ts` | Typed browser API client and response interfaces. |
| `frontend/src/lib/domain.ts` | UI labels, tiers, signal labels, scenario presets, and formatting. |
| `frontend/src/components/` | Payment, decision, policy, simulation, chart, and log UI. |
| `tests/` | Unit, configuration, simulator, policy, ML, API, and parity tests. |
| `tools/` | Parity and latency command-line utilities. |
| `scripts/run_all.ps1` | Windows test/lint/experiment/service workflow. |
| `.github/workflows/ci.yml` | GitHub Actions validation pipeline. |
| `Dockerfile` | Container build for the API and bundled web app. |
| `pyproject.toml` | Python project metadata, extras, pytest configuration, Ruff rules. |

Generated experiment outputs generally go to `results/`. `service/decisions.jsonl` is a local
runtime log, not source code. Model files under `models/` are binary joblib artifacts; decide
deliberately whether to version them in Git because users need a copy of the exact artifact to
reproduce the live model result.

## 4. Configuration and simulation data

`common.config.load_config()` loads and validates the YAML configuration. By default it reads
`configs/default.yaml`. Config models reject unknown and missing keys and report their paths.
Other YAML files can use `extends: default.yaml`; overrides can also be supplied in Python.

```python
from common.config import load_config, with_overrides

cfg = load_config("configs/default.yaml")
cfg2 = load_config(
    "configs/default.yaml",
    overrides={"costs.friction.2": 10},
)
cfg3 = with_overrides(cfg, {"generator": {"evasive": True}})
```

Important default settings include:

- 1,000 users, 30 genuine payments per user, and 300 attacks of each attack type.
- Tuning seeds `[1, 2, 3, 4, 5]`; report seeds `[101, 102, 103, 104, 105]`.
- Five attack types: `simswap`, `screenshare`, `collect`, `replay`, and `stolen`.
- Genuine payment median amounts are generated from a clipped lognormal distribution.
- A small share of genuine transactions are configured as unusually large one-off payments.
- Attack types have different configured distributions for amount ratios, network, payee,
  device, velocity, SIM, remote-access, location, and FRI signals.
- Signal coverage can hide true SIM or remote-access events.
- Evasive generation can make some attacks look more like genuine payments.

### Default synthetic distributions

The following are config parameters, not empirical observations. The genuine user's median
is approximately `round(LogNormal(log(400), 0.8))`, clipped to 60..5,000 rupees. Each genuine
payment is marked as a large one-off with probability 0.03; its ratio is then uniform from
10 to 150. Otherwise the ratio is `exp(0.7 * Normal(0, 1))`. The simulator independently
draws genuine signal flags using the configured rates: new device 2%, new payee 12%, velocity
3%, far location 3%, true SIM-change 0.5%, and true remote-access 0.5%. SIM and remote flags
are then subject to configured observation coverage (90% and 85%, respectively). Genuine
network probabilities are home 45%, mobile 50%, public 5%. Genuine FRI probabilities for
levels 0..3 are 97.5%, 2.0%, 0.4%, and 0.1%.

Attack ratios use a lognormal distribution with a 1.2 minimum. The table summarizes the
default per-attack parameters before observation coverage (FRI vector order is levels 0, 1,
2, 3):

| Attack type | New device | Network home/mobile/public | New payee | Ratio center / sigma | Velocity | True SIM | True remote | Far location | FRI distribution |
|---|---:|---|---:|---:|---:|---:|---:|---:|---|
| SIM swap | 0.95 | 0.10 / 0.60 / 0.30 | 0.95 | 25 / 0.6 | 0.50 | 0.90 | 0.05 | 0.50 | 0.45 / 0.20 / 0.20 / 0.15 |
| Screen-share | 0.03 | 0.50 / 0.50 / 0.00 | 0.90 | 15 / 0.7 | 0.20 | 0.00 | 0.90 | 0.05 | 0.45 / 0.20 / 0.20 / 0.15 |
| Collect | 0.02 | 0.50 / 0.48 / 0.02 | 0.90 | 6 / 0.6 | 0.10 | 0.00 | 0.05 | 0.05 | 0.45 / 0.20 / 0.20 / 0.15 |
| Replay | 0.80 | 0.20 / 0.30 / 0.50 | 0.70 | 8 / 0.6 | 0.70 | 0.10 | 0.05 | 0.40 | 0.90 / 0.05 / 0.03 / 0.02 |
| Stolen | 0.00 | 0.10 / 0.70 / 0.20 | 0.90 | 15 / 0.7 | 0.70 | 0.00 | 0.00 | 0.60 | 0.45 / 0.20 / 0.20 / 0.15 |

The ratio center and sigma parameterize log-space generation:

```text
ratio = max(1.2, exp(log(ratio_center) + sigma * Normal(0, 1)))
```

In normal mode, attack signal flags are generated from these attack-specific probabilities.
Observed SIM and remote flags are additionally gated by coverage. In evasive mode, the
configured generator changes attack behavior: 60% of attack ratios are replaced by
`1 + Uniform(0, 1)`, velocity is hidden, public network is changed to mobile, and FRI is
forced to zero with probability 85%. These are constructed scenarios, not a model of every
real attacker. The user median is sampled from the same configured user-median population.

### Payment row schema (A3)

The simulator dataframes use these columns:

| Field | Meaning |
|---|---|
| `kind` | `legit` or `attack`; training label source, not a model feature. |
| `attack_type` | Attack category for attack rows; null for genuine rows. |
| `median` | User's typical transaction amount. |
| `ratio` | `amount / median`; core relative-value feature. |
| `amount` | Rupee amount, approximately rounded from `median * ratio`. |
| `new_device` | Device is new or unfamiliar. |
| `network` | `home`, `mobile`, or `public`. |
| `new_payee` | Payee has not been used before. |
| `velocity` | Rapid transaction activity flag. |
| `sim_change` | Recent SIM-change signal observed. |
| `remote` | Remote-access app signal observed. |
| `far_location` | Payment location is unusual. |
| `fri` | Payee risk level from 0 to 3. |
| `u` | Seeded random draw for shared outcome simulations (e.g. whether an attempted attack is stopped or a genuine customer abandons). Not a model feature. |

`generate(cfg, seed)` returns `(legit_df, attacks_df)`. It is deterministic for the same config
and seed. The main RNG drives the signal generation. Independent salted streams isolate
evasive choices and genuine outcome draws, so adding/changing those draws does not silently
shift other random sequences. Preserve this isolation when changing the generator.

## 5. Rule engine and tiers

`policy/engine.py` activates signals and adds their configured integer weights. Its public
helpers include `score`, `score_frame`, `tier_for`, and `make_engine`.

### Exact scoring rule

For each payment, first compute the relative amount:

```text
ratio = amount / median
```

The service derives this value from `amount` and `median`; clients do not send a separate
ratio. A signal is active only when its condition is true. The active point signals and
default weights are:

| Signal | Active when | Default points |
|---|---|---:|
| `new_device` | Device is marked new. | 30 |
| `net_mobile` | Network is `mobile`. | 5 |
| `net_public` | Network is `public`. | 15 |
| `new_payee` | Payee is marked new. | 15 |
| `amt_2x_10x` | `2 <= ratio <= 10`. | 10 |
| `amt_over_10x` | `ratio > 10`. | 25 |
| `velocity` | Rapid-payment flag is true. | 10 |
| `sim_change` | Recent SIM-change flag is true. | 25 |
| `remote` | Remote-access flag is true. | 30 |
| `far_location` | Unusual-location flag is true. | 15 |
| `fri_1` | `fri == 1`. | 10 |
| `fri_2` | `fri == 2`. | 20 |
| `fri_3` | `fri == 3`. | 35 |

Network signals are mutually exclusive, amount bands are mutually exclusive, and exactly
one FRI weight is active when FRI is 1, 2, or 3. Other boolean signals can add together.
Zero-weight signals are omitted from the explanation breakdown.

Let `I_j(x)` be 1 when signal `j` is active for transaction `x`, otherwise 0, and let `w_j`
be its configured weight. The raw and displayed scores are:

```text
raw_score(x) = sum_j w_j * I_j(x)
engine_score(x) = min(raw_score(x), score_cap)
```

The default cap is 100. The tier thresholds are configured in ascending order as
`[T1, T2, T3] = [20, 50, 70]`. With the live shift `d`, the tier is:

```text
3, if engine_score >= T3 + d
2, else if engine_score >= T2 + d
1, else if engine_score >= T1 + d
0, otherwise
```

The comparisons are inclusive: a score exactly on a threshold enters that threshold's tier.
The response includes the capped score, raw total, active-signal breakdown, effective
thresholds, tier name, and a policy-version hash.

### Worked examples using default weights

**New payee, amount 9× usual, no other signals**

```text
new_payee: 15
amount 2x-10x: 10
raw score = displayed score = 25
thresholds [20, 50, 70] => tier 1 (step-up)
```

**New payee, amount 180× usual, no other signals**

```text
new_payee: 15
amount over 10x: 25
raw score = displayed score = 40
thresholds [20, 50, 70] => tier 1 (step-up)
```

These are rule-engine point totals, not probabilities. They do not mean "25% risk" or "40%
risk." The second payment scores only 15 points higher than the first because the engine uses
one fixed amount-band weight for every ratio above 10×; it does not keep increasing points
from 11× to 180×.

The configured amount bands are:

- Ratio from 2× through 10× usual: `amt_2x_10x`.
- Ratio above 10×: `amt_over_10x`.
- Values below 2× do not activate an amount band.

| Tier | Default UI meaning |
|---|---|
| `0` | No added check; the normal UPI PIN still applies. |
| `W` | Warning then PIN. This appears in the FRI/simple baseline, not the four engine tiers. |
| `1` | Step-up using biometric or OTP. |
| `2` | Hold and confirm. |
| `3` | Block and call back. |

The UI policy slider adjusts the threshold shift. A lower shift is stricter because lower
scores reach a higher tier sooner. `/policy` can also update weights, thresholds, or reset the
live in-memory policy to config defaults. These runtime policy changes are not persisted to
the YAML file.

The exact behavior is implemented in `policy/engine.py`; `configs/default.yaml` is the
default numerical source. Keep formulas and weight tables here synchronized with that code
and config whenever policy defaults change.

## 6. Baselines and supervised ML challenger

### Simple baselines

`baselines/simple.py` implements:

- `pin_only`: always tier `0`.
- `always_strict`: always tier `1`.
- `amount_rule`: step-up when amount exceeds a fixed rupee threshold.
- `fri_only`: warning or block according to payee FRI.

These are reference policies, not production policies.

### Existing classifier design

`baselines/ml_baseline.py` uses scikit-learn's `HistGradientBoostingClassifier`. It predicts
`kind == "attack"` from ten features:

1. `log(ratio)` with small-value clipping.
2. `new_device`.
3. Mobile network indicator.
4. Public network indicator.
5. `new_payee`.
6. `velocity`.
7. `sim_change`.
8. `remote`.
9. `far_location`.
10. `fri`.

It does not use `amount`, `median`, `kind`, `attack_type`, or `u` directly; ratio is the
relative amount input. `MLScorer.score_df()` returns the predicted attack probability rounded
to an integer percentage (`probability * 100`). `make_ml_engine()` maps that score to the
same nominal thresholds `[20, 50, 70]` (or supplied thresholds/shift).

### What the classifier actually learns

For each training row, the target is binary:

```text
y = 1 when kind == "attack"
y = 0 when kind == "legit"
```

The ten feature columns are assembled in a fixed order by `features()`. The ratio feature is
transformed as `log(clip(ratio, 0.001, infinity))`; boolean and network-indicator features
are converted to numeric values, and FRI is passed as a numeric level. Feature order and
meaning are part of artifact compatibility: if they change, update the feature-schema version,
retrain, and ensure the serving code uses the same transformation.

The estimator is `HistGradientBoostingClassifier(max_iter=100, learning_rate=0.1,
random_state=0)`. It learns an ensemble of decision trees using histogram-based feature
splits. Each tree refines errors from preceding boosting iterations. Training uses
`model.fit(X, y)` on the concatenated generated rows; this code does not perform an internal
train/validation split, probability calibration, hyperparameter search, or early-stopping
protocol. The fixed `random_state` makes estimator randomness repeatable for the same
features/data/order and installed library version.

At inference, `predict_proba(X)[:, 1]` is interpreted as the model's attack-class probability.
The API returns that raw floating-point value. It also computes
`risk_score = round(probability * 100)` (NumPy's `rint` behavior) for the UI, then maps the
integer risk score to a recommended tier using the current policy thresholds and shift.
Changing engine weights affects the engine score; changing its thresholds/shift also affects
the ML recommended tier, but engine weights do not enter the ML feature calculation.

This probability is **not a measured real-world chance of fraud**. In particular:

- Training rows come from the same synthetic generator family as the evaluation data.
- The attack classes are generated in configured equal per-type counts, not according to a
  measured natural attack prevalence.
- The high-value/new-payee augmentation deliberately changes the training data distribution.
- No probability-calibration step is currently performed.
- `predict_proba`'s output can be poorly calibrated or unreliable outside the generated
  feature distribution.

Therefore, a value such as `0.80` should be described as the model's output under this
synthetic training setup, not as evidence that 80% of comparable real payments are fraud.

### High-value new-payee training augmentation

The current config adds deterministic synthetic training-only rows for high-value payments
to a new payee:

- 3,000 rows per training seed.
- Ratio sampled log-uniformly from 10× to 200×.
- 80% labeled `attack`, 20% labeled `legit`.
- Other signals are held to a common simple pattern (home network, no other flags, FRI 0).

This is an explicit assumption chosen for a project scenario, not a statistic learned from
real payment data. Five training seeds add 15,000 such rows to the ordinary generated training
data. They can materially shift the classifier's behavior in this region. Change the
configuration and retrain the artifact together if this assumption changes.

With the default sizes and five tune seeds, the ordinary generated training data contains
150,000 genuine and 7,500 attack rows. The augmentation adds 15,000 rows: 12,000 attack labels
and 3,000 genuine labels. Thus the illustrative training set has 153,000 rows labeled genuine
and 19,500 labeled attack (172,500 total, about 11.3% attack-labeled). These counts change if
the seed list, generator sizes, or ML augmentation config changes. The class share in the
training data is not a real-world prevalence estimate.

The augmentation's feature pattern is deliberately narrow: new payee is true, the network is
home, all other binary risk flags are false, FRI is 0, and `ratio` varies from 10× to 200×.
The generated labels are shuffled deterministically using an independent RNG salt. This
teaches the model the chosen conditional assumption within that pattern, not every possible
combination of high amount, new payee, device, and attack indicators.

The ML dashboard score and rule-engine score have different meanings:

- Engine score = configured rule points added together and capped.
- ML score = estimated synthetic attack probability multiplied by 100 and rounded.

They are not expected to match. The UI explicitly labels this distinction. A synthetic
classifier probability is not a calibrated real-world fraud probability.

### Persisted model artifact

When configured, the service expects a **trusted** joblib metadata dictionary with:

- `model`: fitted estimator exposing `predict_proba`.
- `model_version`: non-empty string displayed by the UI.
- `feature_schema_version`: currently `1`.
- `sklearn_version`: must exactly equal the service's installed scikit-learn version.
- Optional useful provenance: `training_seeds`, `thresholds`.

Joblib uses pickle-based serialization. Never load a model artifact from an untrusted source:
deserialization can execute code. Do not edit the fitted model by hand. Retrain, validate, and
export a new version instead.

## 7. Evaluation and calibration

### Metrics

`eval/metrics.py` evaluates a policy on genuine and attack data using the cost assumptions in
config. Reported values include:

- `friction`: authentication burden per 1,000 genuine transactions, weighted by configured
  tier friction.
- `extra`: genuine transactions receiving any tier other than `0`, per 1,000.
- `abandoned`: estimated genuine abandonments per 1,000, using the genuine row's `u` and
  configured abandonment probabilities.
- `prevented` / `prevented_pct`: share of the total attempted attack value stopped according
  to configured per-tier/per-attack stop probabilities. It is value-weighted, not classifier
  accuracy or attack-count recall.
- Per-attack-type stop shares, hold/block counts, and lost/prevented value.

These metrics depend on placeholder costs and simulator distributions in the YAML. They
describe performance under those assumptions only.

### Cost model and metric calculation

The current default cost tables are:

| Tier | Friction units per genuine payment | Abandonment probability for a genuine payment |
|---|---:|---:|
| `0` | 0 | 0% |
| `W` | 0.5 | 1% |
| `1` | 1 | 2% |
| `2` | 5 | 25% |
| `3` | 10 | 60% |

The assumed probability that an attack is stopped depends on both assigned tier and attack
type:

| Tier | SIM swap | Screen-share | Collect | Replay | Stolen |
|---|---:|---:|---:|---:|---:|
| `0` | 0% | 0% | 0% | 0% | 0% |
| `W` | 5% | 15% | 15% | 2% | 2% |
| `1` | 15% | 10% | 10% | 50% | 35% |
| `2` | 55% | 50% | 50% | 80% | 60% |
| `3` | 90% | 85% | 85% | 95% | 85% |

For genuine rows, the policy assigns a tier. Friction per 1,000 is the sum of friction units
over those rows multiplied by `1000 / number_of_genuine_rows`. `extra` uses the same scaling
but counts rows whose tier is not `0`. Abandonment counts genuine rows where the shared draw
`u` is below the abandonment probability for that tier, also scaled per 1,000.

For attack rows, the policy assigns a tier. The simulator's `u` is compared with the
configured stop probability for that tier and the row's attack type. The report's
`prevented_pct`/`prevented` is:

```text
100 * sum(amount of stopped attack rows) / sum(amount of all attack rows)
```

It is **transaction-value weighted**. It is not the fraction of attacks classified correctly,
the fraction of attack rows stopped, model accuracy, precision, or recall. Per-type
`per_type_stopped` is instead a row share for that attack type. The outcome randomness is
Monte Carlo-style simulation via shared per-row `u`, allowing policies to be compared against
the same stop/abandon outcome draws.

### Binary classifier metrics versus policy simulation metrics

These answer different research questions:

- A confusion matrix, precision, recall, F1, ROC-AUC, or average precision evaluates binary
  attack-label prediction at a specified probability threshold.
- Engine/ML tier metrics evaluate a policy decision and simulated consequences under the
  configured friction, abandonment, and attack-stop tables.
- An ML tier such as `1` means its risk score crosses the tier-1 threshold; it is not itself
  a binary attack classification outcome.

When reporting classifier metrics, state the chosen probability threshold and positive class.
When reporting prevention/friction, state the tier thresholds, strictness shift, config,
scenario (normal/evasive), seeds, and cost assumptions. Avoid calling the two metric families
interchangeably "accuracy."

### Experiment runner

Run the full configured comparison:

```powershell
python -m eval.run_experiment --config configs/default.yaml --out results/default
```

Smoke/quick run:

```powershell
python -m eval.run_experiment --config configs/default.yaml --out results/quick --quick
```

Options include `--seeds`, `--no-ml`, and `--out`. The runner trains its own temporary model
on tune seeds unless `--no-ml` is supplied; it does not automatically load the saved live API
artifact. It evaluates normal/evasive variants on report seeds and writes summaries, per-type
tables, sweep curves, sensitivity results, run metadata, and plots into the output directory.
`--quick` reduces data size/seeds for a smoke run; do not treat it as the full report.

For a reproducible report, preserve the exact command, config copy, Git commit, Python and
scikit-learn versions, seeds, artifact version/hash if using a persisted model, and all
generated output files. The runner writes `config_used.yaml`, `run_info.json`,
`summary_normal.csv`, `summary_evasive.csv`, per-type tables, sweep tables, sensitivity
outputs, and plots. The `*_mean` and `*_std` columns summarize report-seed variation. A
standard deviation over five seeds is not automatically a confidence interval or a formal
significance test.

### Rule calibration

`policy/calibrate.py` searches engine weights and thresholds with a multi-objective procedure:
maximize stopped attack value while minimizing genuine friction. It tunes on the configured
tune seeds, reports on held-out report seeds, and can leave an attack type out. Consult its
CLI help/docstring before running because a full search may be computationally expensive.
Example:

```powershell
python -m policy.calibrate --holdout collect --out results/calibration
```

The checked-in calibrated YAML files are examples/outputs. The default live engine config
continues to come from `configs/default.yaml` unless `UPI_CONFIG` selects another config.

### Optional binary-classifier evaluation snippet

This example evaluates a newly trained scorer on report seeds rather than tune seeds. It
concatenates held-out generated rows, uses `kind == "attack"` as the positive class, and
reports a confusion matrix at probability threshold 0.5 plus threshold-independent average
precision. It does not calibrate the model:

```python
import pandas as pd
from sklearn.metrics import average_precision_score, confusion_matrix, classification_report

from common.config import load_config
from baselines.ml_baseline import features, train_ml
from sim.generate import generate

cfg = load_config("configs/default.yaml")
scorer = train_ml(cfg, list(cfg.seeds.tune))

held_out = []
for seed in cfg.seeds.report:
    legit, attacks = generate(cfg, seed)
    held_out.extend([legit, attacks])
test = pd.concat(held_out, ignore_index=True)
y_true = (test["kind"] == "attack").astype(int).to_numpy()
y_prob = scorer.model.predict_proba(features(test))[:, 1]
y_pred = (y_prob >= 0.5).astype(int)

print("Confusion matrix [ [TN, FP], [FN, TP] ]:")
print(confusion_matrix(y_true, y_pred, labels=[0, 1]))
print(classification_report(y_true, y_pred, target_names=["genuine", "attack"]))
print("Average precision:", average_precision_score(y_true, y_prob))
```

This evaluates the model created by `train_ml` (including configured augmentation), not
necessarily a separately exported artifact unless that exact artifact is loaded and evaluated.
Do not tune a probability threshold on report seeds and then claim those same seeds are an
untouched test set. Use a validation split for threshold selection and reserve an independent
test set for final claims.

### Learned attacker

`sim/attacker.py` models an attacker that searches over a bounded set of attack-generation
parameters. The parameter family can change amount-ratio location/spread, velocity,
far-location, network mix, FRI evasion, new-device/new-payee rates, and SIM/remote behavior;
signals declared immutable for an attack type remain fixed. The objective is attempted attack
value that gets through the target policy, and the search has a configured probe budget.
The learned attacker evaluates candidate strategies on training seeds and reports on
held-out seeds/attack types.

This is a robustness experiment under the attacker's assumed information and parameter
family. It does not prove security against all possible attackers. Results can be circular if
the tested attack family is also used to generate adversarial training examples. Report the
attacker's knowledge, editable signals, probe budget, seed split, held-out family, and
objective.

### How to structure a technical report or IEEE-style paper

The repository can support a reproducible **synthetic simulation study**. A defensible paper
should be explicit about that scope and include at least:

1. **Title and abstract**: name the task and synthetic scope; summarize question, method,
   evaluation split, main measured results, and limitations without claiming real fraud
   performance.
2. **Problem definition**: define a transaction row, binary target, available signals,
   authentication actions/tiers, and what "stopped" and "friction" mean operationally in this
   simulation.
3. **System/policy method**: state the score equation, every weight, cap, amount bands,
   thresholds and shifts; describe simple baselines and clearly separate the live rule
   engine from the challenger model.
4. **Synthetic data method**: list the generator's genuine and attack distributions,
   class construction, signal coverage, evasive settings, row counts, configuration version,
   seeds, training augmentation and the 80/20 assumption. Include the A3 schema/features.
5. **ML method**: identify HistGradientBoostingClassifier, feature transformations, target
   labels, parameter values, training data construction, library versions, artifact
   provenance, and whether probabilities were calibrated (currently they are not).
6. **Experimental protocol**: distinguish tune, validation, and test/report seeds. Report
   whether seed sets are independent and avoid selecting thresholds/hyperparameters based on
   final report seeds.
7. **Metrics**: define binary metrics separately from value stopped, friction, extra checks,
   abandonment, and per-type results. State probability threshold for confusion-matrix
   metrics and tier thresholds for policy metrics.
8. **Results**: provide exact commands/config/Git revision; report all seeds and means plus
   variability. Include per-attack-type and normal/evasive results, class prevalence, and
   enough tables/plots to avoid cherry-picking a single scenario.
9. **Threats to validity**: address synthetic-data realism, class and attack prevalence,
   label assumptions, feature coverage, probability calibration, seed uncertainty,
   out-of-distribution payments, placeholder costs, and the attacker model.
10. **Reproducibility and ethics**: provide environment versions, artifact version/hash or
    artifact access instructions, safe synthetic-only data handling, and a statement that
    this is not a production banking or fraud system.

IEEE formatting is a publishing format, not a guarantee of scientific validity. Use the
target venue's current official template and citation rules. Cite the actual software/library
documentation and relevant method literature you rely on; verify bibliographic details from
primary sources and never invent citations. Do not write unobserved metrics into the paper:
run the experiment, archive the outputs, and report exactly what they show.

Suggested research questions include:

- At a fixed synthetic genuine-friction budget, how does stopped attack value change between
  the default rules, simple baselines, and the ML-derived tier policy?
- How sensitive are the results to the assumed stop, abandon, and friction tables?
- How does performance change between normal and configured evasive attacks?
- Does a held-out attack type or attacker search reduce apparent performance?
- How does the high-value/new-payee augmentation change held-out classifier metrics and
  simulated consequences compared with a model trained without it?

Treat these as questions to test, not conclusions already established by the repository.

## 8. Backend API

The FastAPI application is `service.api:app`. Interactive docs are available at `/docs`.

| Method and path | Purpose |
|---|---|
| `GET /health` | Service status, policy version, config fingerprint. |
| `GET /policy` | Current weights, thresholds, shift, cap, and policy version. |
| `POST /policy` | Update weights/thresholds/shift or reset current policy. |
| `POST /score` | Score one payment using the rule engine and append its decision to the JSONL log. |
| `POST /score/batch` | Score a batch with the rule engine, within configured batch limit, and append decisions. |
| `POST /compare` | Return engine result, simpler baseline tiers, names, and optional ML challenger. |
| `POST /simulate` | Generate a bounded deterministic simulation and engine trade-off curve. |
| `GET /decisions?limit=50` | Read most recent engine decisions. |
| `GET /` | Redirect to `/ui/`. |
| `/ui/` | Built React application. |

Payment JSON fields are `amount`, `median`, `network`, `new_device`, `new_payee`, `velocity`,
`sim_change`, `remote`, `far_location`, and `fri`. Network must be `home`, `mobile`, or
`public`; booleans are strict booleans; FRI is an integer 0..3; amount and median must be
positive; amount is also limited by config. Unknown input keys are rejected.

Example request (PowerShell):

```powershell
$payment = @{
  amount = 45000
  median = 250
  network = "home"
  new_device = $false
  new_payee = $true
  velocity = $false
  sim_change = $false
  remote = $false
  far_location = $false
  fri = 0
} | ConvertTo-Json

Invoke-RestMethod -Uri "http://127.0.0.1:8000/compare" `
  -Method Post -ContentType "application/json" -Body $payment |
  ConvertTo-Json -Depth 6
```

Expected response shape:

```json
{
  "engine": {
    "score": 40,
    "raw_total": 40,
    "tier": "1",
    "tier_name": "Step-up (biometric or OTP)",
    "breakdown": [],
    "thresholds": [20, 50, 70],
    "policy_version": "..."
  },
  "baselines": {},
  "tier_names": {},
  "ml": {
    "attack_probability": 0.8,
    "risk_score": 80,
    "recommended_tier": "3",
    "tier_name": "Block and call back",
    "model_version": "upi-ml-v2"
  }
}
```

The numbers above are an illustrative response shape, not a promised output. If no model is
configured, `ml` is `null`.

### Environment variables

- `UPI_CONFIG`: config path; defaults to `configs/default.yaml`.
- `UPI_DECISION_LOG`: JSONL path; defaults to configured decision log path.
- `UPI_ML_MODEL`: optional trusted model artifact path. Relative paths resolve from repository
  root. The model is loaded once when the app is created; restart the service after changing
  the variable or artifact.

The service fails explicitly at startup if a configured artifact is missing or has an invalid
schema/version/scikit-learn compatibility. The model is used only by `/compare`; `/score`,
`/score/batch`, and `/simulate` remain rule-engine functionality.

The decision log stores rule-engine decisions from `/score` and `/score/batch`; compare calls
do not currently append the ML result to that log.

## 9. Frontend behavior

The frontend is a React SPA under `frontend/`.

- **Simulation**: run normal/evasive simulator calls, see policy trade-offs and KPIs.
- **Score a payment**: select a preset or enter inputs; browser submits `POST /compare`.
- **Decision card**: shows rule-engine score/tier/breakdown, payer experience, ML challenger
  probability/score/recommended tier when available, and simpler baselines.
- **Decision log**: shows `/decisions` results written by engine score endpoints.
- The application displays the model as advisory and explains why model score and engine
  points differ.

The API client types live in `frontend/src/lib/api.ts`. Keep them consistent with Pydantic
response schemas in `service/schemas.py`. Vite's production `outDir` is `service/web`; building
frontend regenerates hashed assets and `service/web/index.html`. Commit the frontend source
and generated `service/web/` output together when the project expects the built UI to be
checked in.

## 10. Install, run, and develop locally (Windows PowerShell)

From the repository root:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -e ".[dev]"
```

If PowerShell prevents venv activation, use the interpreter directly instead, for example
`.\.venv\Scripts\python.exe -m pytest`.

To install optional ML packages as well:

```powershell
python -m pip install -e ".[dev,ml]"
```

Run tests/lint:

```powershell
python -m ruff check .
python -m pytest -rs
```

Start the API and UI:

```powershell
python -m uvicorn service.api:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000/` or `http://127.0.0.1:8000/ui/`. Open `http://127.0.0.1:8000/docs`
for interactive API documentation.

With the optional model, set the path in the same PowerShell window before starting Uvicorn:

```powershell
$env:UPI_ML_MODEL = (Resolve-Path .\models\upi-ml-v2.joblib).Path
python -m uvicorn service.api:app --host 127.0.0.1 --port 8000
```

Run the complete Windows workflow (lint, tests, experiment, then service):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\run_all.ps1
```

Add `-SkipServe` to omit the final long-running server. `-Config configs/calibrated.yaml`
selects another config and `-Port 8010` changes the service port.

### Frontend development/build

```powershell
Push-Location frontend
npm ci
npm run dev
```

Vite's development server proxies API routes to `http://127.0.0.1:8000`; start the API too.
To build static frontend files for FastAPI:

```powershell
Push-Location frontend
npm ci
npm run build
Pop-Location
```

The build runs TypeScript project checks and Vite. It writes into `service/web/`. If dashboard
source changes do not appear in the served app, rebuild, ensure Uvicorn is serving this
checkout, and hard-refresh the browser (Ctrl+Shift+R).

### Docker

The base image is Python 3.12 slim. Build and run:

```powershell
docker build -t upi-stepup .
docker run --rm -p 8000:8000 upi-stepup
```

The checked-in Dockerfile installs core dependencies, not optional ML dependencies, and
doesn't copy local `models/` by default. To serve a model in Docker, intentionally extend the
image/runtime configuration to install the `ml` extra, provide a trusted artifact securely,
set `UPI_ML_MODEL`, and verify scikit-learn compatibility. Do not assume a host path is visible
inside a container.

## 11. Train and export an ML artifact in Google Colab

Use the **updated branch/commit** that contains the ML training changes. If an old Colab
runtime already imported the repository modules, restart the runtime after updating/cloning
so Python doesn't continue using stale imports.

Example notebook cells:

```python
%cd /content
!git clone -b <branch-name> https://github.com/SarveshC11/upi-setup.git
%cd /content/upi-setup
!pip install -e ".[ml]" "scikit-learn==1.6.1"
```

If using the default branch, omit `-b <branch-name>`. Confirm the config contains the
augmentation before training:

```python
from common.config import load_config
cfg = load_config("configs/default.yaml")
print(cfg.ml_training)
```

Train only with the configured tune seeds:

```python
import sklearn
from baselines.ml_baseline import train_ml

scorer = train_ml(cfg, list(cfg.seeds.tune))
print("Training seeds:", list(cfg.seeds.tune))
print("scikit-learn:", sklearn.__version__)
```

Probe a high-value new-payee payment:

```python
import pandas as pd
from baselines.ml_baseline import features

probe = pd.DataFrame([{
    "ratio": 180.0,
    "new_device": False,
    "network": "home",
    "new_payee": True,
    "velocity": False,
    "sim_change": False,
    "remote": False,
    "far_location": False,
    "fri": 0,
}])

probability = float(scorer.model.predict_proba(features(probe))[0, 1])
print(f"Estimated attack probability: {probability:.1%}")
print("ML score:", int(scorer.score_df(probe)[0]))
```

Check broader held-out performance too; a single probe is not a model evaluation. Use report
seeds (not tune seeds) and metrics appropriate to class imbalance, such as precision, recall,
confusion matrix, and average precision. The project's experiment runner evaluates policy
outcomes, but does not certify real-world predictive quality.

Export a metadata wrapper:

```python
import joblib
from google.colab import files

artifact = {
    "model": scorer.model,
    "model_version": "upi-ml-v2",
    "feature_schema_version": 1,
    "sklearn_version": sklearn.__version__,
    "training_seeds": list(cfg.seeds.tune),
    "thresholds": [20, 50, 70],
}
joblib.dump(artifact, "upi-ml-v2.joblib")
files.download("upi-ml-v2.joblib")
```

Copy the file into `models/` locally if desired, point `UPI_ML_MODEL` at it, and restart
Uvicorn. Verify `model_version` in the `/compare` response. Keep the matching scikit-learn
version installed; the API checks exact version equality.

## 12. Tests and validation map

- `tests/test_config.py`: configuration parsing, validation, and overrides.
- `tests/test_marginals.py`, `tests/test_scenarios.py`: generator distributions, determinism,
  signal pairing, and scenario properties.
- `tests/test_metrics.py`: cost-weighted evaluation and sweep behavior.
- `tests/test_ml_baseline.py`: ML augmentation determinism/labels and a high-value new-payee
  model probe.
- `tests/test_calibrate.py`: policy-calibration behavior.
- `tests/test_attacker.py`: attacker optimizer and held-out protocol behavior.
- `tests/test_api.py`: FastAPI endpoints, validation, logs, simulation, and served frontend.
- `tests/test_pipeline.py`: full pipeline smoke tests.
- `tests/test_parity.py`: Python-vs-reference parity where Node is available.

Useful focused commands:

```powershell
python -m pytest tests\test_ml_baseline.py tests\test_config.py
python -m pytest tests\test_api.py
python -m pytest
python -m ruff check .
```

Frontend:

```powershell
Push-Location frontend
npm ci
npx eslint src
npx tsc -b
npm run build
Pop-Location
```

CI is defined in `.github/workflows/ci.yml`. It checks Python on 3.11 and 3.12, frontend with
Node 22, and a Docker smoke test. CI installs `.[dev]`, not the optional `ml` extra; ML tests
should skip cleanly when scikit-learn is unavailable unless CI is deliberately expanded to
install that extra.

## 13. Common troubleshooting

### `ModuleNotFoundError: joblib` or `sklearn`

Install the project's ML extra in the same interpreter used to run Uvicorn or inspect the
artifact:

```powershell
python -m pip install -e ".[ml]"
```

### Artifact load error mentioning `_loss` or another module

First check Python/scikit-learn versions and that the artifact was exported from the expected
estimator/code. Do not create fake Python modules to satisfy pickle imports. Retrain/re-export
from a clean environment with compatible package versions if necessary.

### Artifact version mismatch

The service compares the artifact's `sklearn_version` with installed `sklearn.__version__`.
Install the exact matching version in the service environment or export again using that
environment's version, then restart the API.

### Model response is null

Check that `UPI_ML_MODEL` is set in the same environment/window that starts the API. Relative
paths resolve from repository root. Restart after changing the variable. In a container,
confirm the file was actually mounted/copied at the configured path.

### `/compare` contains `ml`, but dashboard shows no model panel

The panel appears on **Score a payment**, after scoring. Confirm that the browser's
`POST /compare` response contains a non-null `ml`, rebuild the frontend into `service/web/`,
confirm the server is using this repository checkout, then hard-refresh.

### Rule score and ML score differ

They are intentionally distinct: the rule engine sums explicit risk weights; the classifier
converts a learned synthetic attack probability to a rounded 0-100 display score. A big
difference may signal model/data mismatch or unsupported input region, but does not mean one
score is numerically calibrated to the other. Check the trained artifact version, feature
schema, training config, and held-out metrics.

### Model scores appear as zero

The UI rounds probability to one decimal percentage and integer ML score. A probability near
zero may display `0.0%` and score `0`; inspect the API's raw `attack_probability` to understand
the unrounded value.

## 14. Engineering conventions and safe change workflow

1. Read the relevant source, config, and focused tests before changing behavior.
2. Treat `configs/default.yaml` as the default numerical source of truth; avoid duplicating
   tunable values elsewhere.
3. Keep simulator changes deterministic and preserve independent RNG stream semantics.
4. Keep API request/response schemas in sync with frontend types.
5. Keep the model advisory unless requirements explicitly change; avoid silently allowing it
   to override the engine.
6. Add focused tests for new behavior and run the narrowest relevant test first.
7. Run Ruff for Python and TypeScript checks/build for UI changes.
8. Rebuild and commit generated `service/web/` assets when frontend source changes.
9. Keep binary model artifacts out of commits unless the team explicitly wants the artifact
   versioned; if committed, include provenance and exact dependency version.
10. Never claim tests/builds passed unless they were actually run.

For code assistants: make precise changes, preserve existing behavior, use explicit failures
for invalid artifact/config states, and document synthetic assumptions. Before implementing a
feature, identify which component owns it and add tests at that component boundary.

## 15. Limitations and future work

- All data and assumptions are synthetic and generated by this repository.
- A 80/20 attack/genuine augmentation for high-value new payees is a chosen modeling assumption,
  not empirical evidence.
- The learned probabilities are not established as calibrated estimates of real fraud risk.
- Training and reporting seeds are separated, but both come from the same simulator family;
  performance can be optimistic and out-of-distribution behavior can be poor.
- Evaluation's stopped-value, friction, and abandonment metrics depend on configured
  placeholder costs.
- The rule engine and ML classifier use different score semantics.
- The live API does not use the learned model to authorize/block payments; it returns a
  challenger response from `/compare`.
- The service has no production identity, authorization, privacy, monitoring, model registry,
  drift detection, or real banking integration. Do not deploy it as a financial service.

Before any real-world use, one would need lawful representative labeled data, privacy/security
review, independent validation, probability calibration, operational monitoring, abuse
testing, model governance, authorization, audit requirements, and domain/regulatory review.
Those are outside the scope of this demo.

## 16. Prompt template for another coding assistant

When giving this repository and handbook to another assistant, a useful instruction is:

> Read `PROJECT_HANDBOOK.md` and the relevant source/tests before changing code. This is a
> synthetic UPI step-up authentication demo, not production fraud software. Preserve the
> rule engine as authoritative unless explicitly requested otherwise. Keep config/schema/UI
> contracts consistent, preserve seeded RNG behavior, add focused tests, run the relevant
> checks, and report any validation that could not be run. Do not treat synthetic probabilities
> or costs as real-world facts.
