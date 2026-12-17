# Step 3: anti-scam policies compared (test seeds)

Synthetic data only. Test seeds [101, 102, 103, 104, 105], never used for training or tuning. 'Scam money stopped' = share of scam rupees that never reached a cash-out, averaged over test periods.

| Policy | Scam money stopped | Range | Takeover | Manipulation | Honest friction |
|---|---|---|---|---|---|
| Today: freeze after a complaint | **13.6%** | 7.0 to 19.2% | 22.2% | 8.7% | none before a complaint |
| 4-hour delay, first payment > Rs 2,000 | **34.7%** | 28.9 to 42.8% | 63.7% | 19.0% | 26.0 per 1,000 honest payments delayed 4 h |
| 1-hour delay, payments > Rs 10,000 | **29.4%** | 24.6 to 38.2% | 57.4% | 14.2% | 12.1 per 1,000 honest payments delayed 1 h |
| Layer 1 only: risk model at the payer | **66.8%** | 63.1 to 71.6% | 95.2% | 51.6% | 39.3 per 1,000 step-up, 10.8 per 1,000 held/blocked |
| Layer 2 only: receiving-account guard | **37.1%** | 31.2 to 49.4% | 28.6% | 41.3% | 7.4 honest accounts per period had a transfer paused ~15 min (sellers/donations/landlords 7.0, troublemaker-targeted shops 0.4, ordinary 0.0) |
| Guard + follow the hop | **37.9%** | 31.3 to 49.6% | 29.2% | 42.0% | 7.4 honest accounts per period had a transfer paused ~15 min (sellers/donations/landlords 7.0, troublemaker-targeted shops 0.4, ordinary 0.0) |
| Guard + follow the hop from watch (upper bound) | **38.3%** | 31.7 to 50.0% | 29.2% | 42.6% | 7.4 honest accounts per period had a transfer paused ~15 min (sellers/donations/landlords 7.0, troublemaker-targeted shops 0.4, ordinary 0.0) |
| Guard + follow the hop + complaints | **44.9%** | 40.3 to 56.1% | 31.3% | 51.6% | 7.4 honest accounts per period had a transfer paused ~15 min (sellers/donations/landlords 7.0, troublemaker-targeted shops 0.4, ordinary 0.0) |
| Full system: layer 1 + guard + follow + complaints | **80.3%** | 76.0 to 85.3% | 95.2% | 72.3% | 39.3 per 1,000 step-up, 10.8 per 1,000 held/blocked; 7.4 honest accounts per period had a transfer paused ~15 min (sellers/donations/landlords 7.0, troublemaker-targeted shops 0.4, ordinary 0.0) |

![Scam money stopped per policy](money_stopped.png)

Every policy keeps today's complaint process (the cooling-off rows add their delay on top of it), so each row shows what that policy adds.

Following the hop: in the simulation every account after the first mule belongs to the scam ring, so the honest cost of holding those accounts is not measured. A real system would hold only the amount traced from the stopped account, for review.

## Why tracing adds little: where scam money was when the guard first watched the mule
| Share of scam rupees | % |
|---|---|
| Arrived before watch, already cashed out | 16.3 |
| Arrived before watch, in the next account (what tracing can reach) | 0.6 |
| Arrived before watch, still at the mule (the guard's pause can reach it) | 3.8 |
| Arrived after the account was on watch | 43.9 |
| Mule never went on watch | 35.5 |

Tracing can only reach money that is in the next account at the moment the mule is recognised, and mule rings cash out within hours. The money the guard misses is mostly at mules it never recognises, or money that left before it did. The bottleneck is recognising mules earlier and more often, not tracing further.

## Abuse test (troublemakers paying a busy shop while pretending to be on a call)
- Shops targeted per period: 6.0; shops that met a pause: 0.4 (a ~15 min pause on one outgoing transfer, released by an identity check; the shop keeps receiving money).
- Honest look-alike accounts (sellers, donation drives, landlords) per period: 47.6; paused: 7.0. Ordinary honest accounts paused: 0.0.

## Key assumptions
- Complaints: who reports and how late comes from `reporting:` in configs/data/v2.yaml (takeover 70% within 1-72 h; manipulation 40% within 6 h to 3 weeks). Freezes land 24 h after a complaint, or instantly if the account was already on the guard's watch list.
- Victims cancel during a cooling-off delay: takeover 0.6, manipulation 0.15.
- Sender-side stop chance by tier: {'takeover': {'1': 0.35, '2': 0.7, '3': 0.95}, 'manipulation': {'1': 0.05, '2': 0.3, '3': 0.6}}.
- Rented real-person mule accounts pass the identity check 0.5 of the time.

## Sensitivity: scam money stopped (%) as the uncertain assumptions change
| report_prob_scale | rented_mule_kyc_pass | manipulation_cancel_prob | sender_stop_scale | today | cooling_4h | cooling_rbi_1h | sender_model | guard | guard_follow | guard_follow_watch | guard_follow_today | full_system |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 0.5 | 0.25 | 0.05 | 0.5 | 9.3 | 27.6 | 24.0 | 35.0 | 39.2 | 40.0 | 40.4 | 43.3 | 60.7 |
| 0.5 | 0.25 | 0.05 | 1.0 | 9.3 | 27.6 | 24.0 | 65.7 | 39.2 | 40.0 | 40.4 | 43.3 | 80.7 |
| 0.5 | 0.25 | 0.15 | 0.5 | 9.3 | 31.8 | 26.1 | 35.0 | 39.2 | 40.0 | 40.4 | 43.3 | 60.7 |
| 0.5 | 0.25 | 0.15 | 1.0 | 9.3 | 31.8 | 26.1 | 65.7 | 39.2 | 40.0 | 40.4 | 43.3 | 80.7 |
| 0.5 | 0.25 | 0.3 | 0.5 | 9.3 | 38.7 | 30.0 | 35.0 | 39.2 | 40.0 | 40.4 | 43.3 | 60.7 |
| 0.5 | 0.25 | 0.3 | 1.0 | 9.3 | 38.7 | 30.0 | 65.7 | 39.2 | 40.0 | 40.4 | 43.3 | 80.7 |
| 0.5 | 0.5 | 0.05 | 0.5 | 9.3 | 27.6 | 24.0 | 35.0 | 33.6 | 34.3 | 34.7 | 38.7 | 57.1 |
| 0.5 | 0.5 | 0.05 | 1.0 | 9.3 | 27.6 | 24.0 | 65.7 | 33.6 | 34.3 | 34.7 | 38.7 | 78.1 |
| 0.5 | 0.5 | 0.15 | 0.5 | 9.3 | 31.8 | 26.1 | 35.0 | 33.6 | 34.3 | 34.7 | 38.7 | 57.1 |
| 0.5 | 0.5 | 0.15 | 1.0 | 9.3 | 31.8 | 26.1 | 65.7 | 33.6 | 34.3 | 34.7 | 38.7 | 78.1 |
| 0.5 | 0.5 | 0.3 | 0.5 | 9.3 | 38.7 | 30.0 | 35.0 | 33.6 | 34.3 | 34.7 | 38.7 | 57.1 |
| 0.5 | 0.5 | 0.3 | 1.0 | 9.3 | 38.7 | 30.0 | 65.7 | 33.6 | 34.3 | 34.7 | 38.7 | 78.1 |
| 0.5 | 0.75 | 0.05 | 0.5 | 9.3 | 27.6 | 24.0 | 35.0 | 29.1 | 29.6 | 30.0 | 35.3 | 54.3 |
| 0.5 | 0.75 | 0.05 | 1.0 | 9.3 | 27.6 | 24.0 | 65.7 | 29.1 | 29.6 | 30.0 | 35.3 | 76.2 |
| 0.5 | 0.75 | 0.15 | 0.5 | 9.3 | 31.8 | 26.1 | 35.0 | 29.1 | 29.6 | 30.0 | 35.3 | 54.3 |
| 0.5 | 0.75 | 0.15 | 1.0 | 9.3 | 31.8 | 26.1 | 65.7 | 29.1 | 29.6 | 30.0 | 35.3 | 76.2 |
| 0.5 | 0.75 | 0.3 | 0.5 | 9.3 | 38.7 | 30.0 | 35.0 | 29.1 | 29.6 | 30.0 | 35.3 | 54.3 |
| 0.5 | 0.75 | 0.3 | 1.0 | 9.3 | 38.7 | 30.0 | 65.7 | 29.1 | 29.6 | 30.0 | 35.3 | 76.2 |
| 1.0 | 0.25 | 0.05 | 0.5 | 13.6 | 30.6 | 27.4 | 38.0 | 42.6 | 43.3 | 43.7 | 48.4 | 64.2 |
| 1.0 | 0.25 | 0.05 | 1.0 | 13.6 | 30.6 | 27.4 | 66.8 | 42.6 | 43.3 | 43.7 | 48.4 | 82.5 |
| 1.0 | 0.25 | 0.15 | 0.5 | 13.6 | 34.7 | 29.4 | 38.0 | 42.6 | 43.3 | 43.7 | 48.4 | 64.2 |
| 1.0 | 0.25 | 0.15 | 1.0 | 13.6 | 34.7 | 29.4 | 66.8 | 42.6 | 43.3 | 43.7 | 48.4 | 82.5 |
| 1.0 | 0.25 | 0.3 | 0.5 | 13.6 | 41.4 | 33.2 | 38.0 | 42.6 | 43.3 | 43.7 | 48.4 | 64.2 |
| 1.0 | 0.25 | 0.3 | 1.0 | 13.6 | 41.4 | 33.2 | 66.8 | 42.6 | 43.3 | 43.7 | 48.4 | 82.5 |
| 1.0 | 0.5 | 0.05 | 0.5 | 13.6 | 30.6 | 27.4 | 38.0 | 37.2 | 37.9 | 38.3 | 44.9 | 61.3 |
| 1.0 | 0.5 | 0.05 | 1.0 | 13.6 | 30.6 | 27.4 | 66.8 | 37.2 | 37.9 | 38.3 | 44.9 | 80.3 |
| 1.0 | 0.5 | 0.15 | 0.5 | 13.6 | 34.7 | 29.4 | 38.0 | 37.2 | 37.9 | 38.3 | 44.9 | 61.3 |
| 1.0 | 0.5 | 0.15 | 1.0 | 13.6 | 34.7 | 29.4 | 66.8 | 37.2 | 37.9 | 38.3 | 44.9 | 80.3 |
| 1.0 | 0.5 | 0.3 | 0.5 | 13.6 | 41.4 | 33.2 | 38.0 | 37.2 | 37.9 | 38.3 | 44.9 | 61.3 |
| 1.0 | 0.5 | 0.3 | 1.0 | 13.6 | 41.4 | 33.2 | 66.8 | 37.2 | 37.9 | 38.3 | 44.9 | 80.3 |
| 1.0 | 0.75 | 0.05 | 0.5 | 13.6 | 30.6 | 27.4 | 38.0 | 32.7 | 33.2 | 33.6 | 41.9 | 59.0 |
| 1.0 | 0.75 | 0.05 | 1.0 | 13.6 | 30.6 | 27.4 | 66.8 | 32.7 | 33.2 | 33.6 | 41.9 | 78.9 |
| 1.0 | 0.75 | 0.15 | 0.5 | 13.6 | 34.7 | 29.4 | 38.0 | 32.7 | 33.2 | 33.6 | 41.9 | 59.0 |
| 1.0 | 0.75 | 0.15 | 1.0 | 13.6 | 34.7 | 29.4 | 66.8 | 32.7 | 33.2 | 33.6 | 41.9 | 78.9 |
| 1.0 | 0.75 | 0.3 | 0.5 | 13.6 | 41.4 | 33.2 | 38.0 | 32.7 | 33.2 | 33.6 | 41.9 | 59.0 |
| 1.0 | 0.75 | 0.3 | 1.0 | 13.6 | 41.4 | 33.2 | 66.8 | 32.7 | 33.2 | 33.6 | 41.9 | 78.9 |
