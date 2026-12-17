# Layer 2 check: manipulation bit + receiving-account guard

Synthetic data only. 10 simulated two-week periods (seeds [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]); test seeds untouched. Averages per period, range across periods in brackets.

## The bit: share of payments flagged
| group | payments | context_pct | bit_pct |
|---|---|---|---|
| honest (ordinary) | 59400.00 | 22.57 | 3.30 |
| honest (look-alike payers) | 540.00 | 76.44 | 56.63 |
| honest (troublemakers) | 60.00 | 94.83 | 84.00 |
| takeover attacks | 165.00 | 20.97 | 20.91 |
| manipulation attacks | 749.00 | 94.90 | 91.83 |

Per attack type (% flagged):

| attack_type | bit_pct |
|---|---|
| collect | 94.70 |
| fake_care | 85.60 |
| phishing_link | 96.90 |
| qr_scam | 92.30 |
| replay | 18.20 |
| screenshare | 91.20 |
| simswap | 22.20 |
| stolen | 22.40 |

## Guard v1: hold all incoming money once tripped (for comparison)
- Scam money held on arrival: 46.3% (range 39.5 to 53.9)
- Honest look-alike accounts held: **28.4** of 47 per period
- Troublemaker-targeted shops held: 3.9 of 6; ordinary honest accounts held: 0.10

## Guard v2: quiet watch, pause only fast pass-through, release by identity check
- Settings: watch {'full_weight_amount': 2000.0, 'half_life_hours': 24.0, 'lookback_hours': 168.0, 'score_threshold': 2.0, 'min_flagged_payers': 3, 'min_flagged_share': 0.3, 'hold_hours': 48.0}, pause {'watch_hours': 72.0, 'window_hours': 48.0, 'min_pass_through': 0.7, 'min_amount': 1000.0}
- Assumptions: {'honest_release_minutes': 15.0, 'rented_mule_kyc_pass': 0.5}
- Mule accounts put on watch: 62.4%
- **Scam money stuck at the mule (never moved on): 29.5%** (range 23.9 to 36.3)
  - young mules 45.3%, rented old mules 15.1%, mixed-use mules 13.0%
- Mule accounts with some money stopped: 44.5%
- Honest accounts that met a pause, per period: ordinary **0.0** (range 0 to 0), look-alikes **6.6** of 47 (range 2 to 9), troublemaker targets **1.3** of 6
- Honest transfers paused: 23.7 of 37443 per period, each released after the identity check (about 15 min)

## Guard v2 settings grid (guard-validation periods)
| score_threshold | min_flagged_share | min_pass_through | window_hours | scam_money_stopped_pct | aged_mule_money_stopped_pct | mixed_mule_money_stopped_pct | honest_accounts_paused_per_period | lookalike_accounts_paused | abuse_targets_paused | honest_transfers_paused |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.00 | 0.50 | 0.70 | 48.00 | 25.09 | 10.44 | 7.48 | 6.80 | 6.20 | 0.60 | 20.50 |
| 2.00 | 0.50 | 0.70 | 24.00 | 24.45 | 10.33 | 7.27 | 7.40 | 7.00 | 0.40 | 22.00 |
| 2.00 | 0.30 | 0.70 | 48.00 | 29.50 | 15.09 | 12.97 | 7.90 | 6.60 | 1.30 | 23.70 |
| 2.00 | 0.30 | 0.70 | 24.00 | 28.97 | 15.03 | 13.24 | 8.90 | 7.60 | 1.30 | 25.20 |
| 1.00 | 0.50 | 0.70 | 48.00 | 27.16 | 11.43 | 8.47 | 9.80 | 8.80 | 0.60 | 25.70 |
| 1.00 | 0.50 | 0.70 | 24.00 | 26.48 | 11.34 | 8.28 | 9.90 | 9.00 | 0.40 | 26.60 |
| 2.00 | 0.50 | 0.50 | 24.00 | 25.85 | 10.83 | 7.97 | 9.90 | 9.40 | 0.50 | 37.00 |
| 2.00 | 0.50 | 0.50 | 48.00 | 26.92 | 11.30 | 8.34 | 10.50 | 9.90 | 0.60 | 37.20 |
| 2.00 | 0.30 | 0.50 | 24.00 | 30.69 | 15.65 | 14.41 | 11.70 | 10.00 | 1.70 | 41.70 |
| 2.00 | 0.30 | 0.50 | 48.00 | 31.74 | 16.10 | 14.72 | 11.90 | 10.40 | 1.50 | 41.90 |
| 1.00 | 0.30 | 0.70 | 48.00 | 31.94 | 16.59 | 15.09 | 12.40 | 9.80 | 1.40 | 31.50 |
| 1.00 | 0.30 | 0.70 | 24.00 | 31.46 | 16.70 | 15.70 | 13.00 | 10.20 | 1.40 | 32.40 |
| 1.00 | 0.50 | 0.50 | 24.00 | 27.90 | 11.84 | 9.00 | 13.50 | 12.50 | 0.50 | 43.80 |
| 1.00 | 0.50 | 0.50 | 48.00 | 29.02 | 12.29 | 9.35 | 14.10 | 13.10 | 0.60 | 44.30 |
| 1.00 | 0.30 | 0.50 | 48.00 | 34.31 | 17.75 | 17.21 | 17.00 | 14.10 | 1.70 | 52.00 |
| 1.00 | 0.30 | 0.50 | 24.00 | 33.22 | 17.37 | 16.99 | 17.10 | 13.70 | 1.80 | 51.50 |
