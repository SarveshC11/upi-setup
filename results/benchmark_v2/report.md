# Model benchmark on synthetic data v2

All rows are synthetic (configs/data/v2.yaml). These numbers compare models under the simulator's assumptions; they are not real-world fraud rates.

- Winner (selected on validation seeds only): **histgb_monotonic** with the rules floor from 70 points
- Rule: best never-lowers-risk system (statistical tie within 0.01 AP; preferred because it needs no extra library).
- Best system of any kind on validation: lightgbm + rules floor from 70 (0.045 average precision higher). It is not eligible because adding a risk signal can lower its score, which a live demo or an attacker can expose.
- Test attack share: 1.50%; rows: {'train': 304570, 'validation': 121828, 'test': 304570}
- Seeds: train [1, 2, 3, 4, 5], validation [11, 12], test [101, 102, 103, 104, 105]
- Budget X% = threshold set on validation so X% of genuine payments get a check.
- monotonic_violation_rate: share of tests where switching a risk signal ON lowered the score at all. decision_lost_rate: share where that drop removed a 5%-budget flag (changed the decision).

## Test seeds, normal attacks (sorted by validation average precision)
| model | avg_precision | roc_auc | recall_at_1pct | recall_at_5pct | recall_takeover_at_5pct | recall_manipulation_at_5pct | value_caught_at_5pct | genuine_flagged_at_5pct | monotonic_violation_rate | decision_lost_rate | latency_ms_p50 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| lightgbm | 0.863 | 0.994 | 0.875 | 0.977 | 0.988 | 0.975 | 0.987 | 0.049 | 0.257 | 0.004 | 0.745 |
| histgb | 0.866 | 0.995 | 0.874 | 0.980 | 0.987 | 0.978 | 0.988 | 0.049 | 0.200 | 0.003 | 2.112 |
| xgboost | 0.861 | 0.994 | 0.868 | 0.977 | 0.988 | 0.974 | 0.987 | 0.049 | 0.227 | 0.004 | 1.307 |
| random_forest | 0.866 | 0.993 | 0.876 | 0.968 | 0.990 | 0.964 | 0.987 | 0.049 | 0.094 | 0.001 | 10.578 |
| lightgbm_monotonic | 0.828 | 0.992 | 0.824 | 0.963 | 0.993 | 0.957 | 0.988 | 0.049 | 0.000 | 0.000 | 0.730 |
| xgboost_monotonic | 0.828 | 0.992 | 0.825 | 0.963 | 0.989 | 0.957 | 0.989 | 0.049 | 0.000 | 0.000 | 1.307 |
| histgb_monotonic | 0.827 | 0.992 | 0.826 | 0.965 | 0.990 | 0.959 | 0.989 | 0.049 | 0.000 | 0.000 | 1.623 |
| logistic_regression | 0.715 | 0.984 | 0.721 | 0.913 | 0.978 | 0.899 | 0.955 | 0.049 | 0.111 | 0.001 | 0.840 |
| histgb_monotonic_legacy10 | 0.608 | 0.981 | 0.516 | 0.908 | 0.956 | 0.897 | 0.972 | 0.048 | 0.000 | 0.000 | 1.705 |
| isolation_forest | 0.518 | 0.958 | 0.526 | 0.770 | 0.968 | 0.726 | 0.892 | 0.050 | 0.009 | 0.000 | 10.884 |
| rules_v1 | 0.381 | 0.945 | 0.393 | 0.637 | 0.971 | 0.563 | 0.864 | 0.047 | 0.000 | 0.000 | 0.027 |

## Test seeds, fully evasive attacks
| model | avg_precision | roc_auc | recall_at_1pct | recall_at_5pct | recall_takeover_at_5pct | recall_manipulation_at_5pct | value_caught_at_5pct | genuine_flagged_at_5pct | monotonic_violation_rate | decision_lost_rate | latency_ms_p50 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| lightgbm | 0.377 | 0.965 | 0.409 | 0.807 | 0.779 | 0.814 | 0.842 | 0.049 | 0.257 | 0.004 | 0.745 |
| histgb | 0.350 | 0.965 | 0.382 | 0.804 | 0.735 | 0.819 | 0.843 | 0.049 | 0.200 | 0.003 | 2.112 |
| xgboost | 0.340 | 0.963 | 0.385 | 0.803 | 0.761 | 0.812 | 0.838 | 0.049 | 0.227 | 0.004 | 1.307 |
| random_forest | 0.330 | 0.946 | 0.360 | 0.743 | 0.816 | 0.727 | 0.811 | 0.049 | 0.094 | 0.001 | 10.578 |
| lightgbm_monotonic | 0.289 | 0.950 | 0.303 | 0.680 | 0.715 | 0.672 | 0.748 | 0.049 | 0.000 | 0.000 | 0.730 |
| xgboost_monotonic | 0.258 | 0.951 | 0.282 | 0.674 | 0.695 | 0.670 | 0.743 | 0.049 | 0.000 | 0.000 | 1.307 |
| histgb_monotonic | 0.256 | 0.952 | 0.279 | 0.689 | 0.699 | 0.686 | 0.757 | 0.049 | 0.000 | 0.000 | 1.623 |
| logistic_regression | 0.227 | 0.936 | 0.274 | 0.614 | 0.618 | 0.613 | 0.637 | 0.049 | 0.111 | 0.001 | 0.840 |
| histgb_monotonic_legacy10 | 0.199 | 0.938 | 0.194 | 0.620 | 0.653 | 0.613 | 0.723 | 0.048 | 0.000 | 0.000 | 1.705 |
| isolation_forest | 0.092 | 0.854 | 0.118 | 0.328 | 0.567 | 0.275 | 0.360 | 0.050 | 0.009 | 0.000 | 10.884 |
| rules_v1 | 0.107 | 0.865 | 0.156 | 0.287 | 0.656 | 0.206 | 0.302 | 0.047 | 0.000 | 0.000 | 0.027 |

## Recall per attack type at 5% budget (normal)
| model | simswap | stolen | replay | screenshare | collect | qr_scam | fake_care | phishing_link |
|---|---|---|---|---|---|---|---|---|
| rules_v1 | 1.000 | 0.953 | 0.960 | 0.906 | 0.485 | 0.496 | 0.610 | 0.375 |
| logistic_regression | 0.985 | 0.975 | 0.975 | 0.969 | 0.948 | 0.750 | 0.944 | 0.934 |
| random_forest | 0.989 | 0.993 | 0.989 | 0.981 | 0.975 | 0.929 | 0.974 | 0.971 |
| histgb | 0.982 | 0.985 | 0.993 | 0.983 | 0.978 | 0.961 | 0.986 | 0.985 |
| histgb_monotonic | 0.982 | 0.996 | 0.993 | 0.983 | 0.992 | 0.909 | 0.963 | 0.975 |
| lightgbm | 0.985 | 0.989 | 0.989 | 0.980 | 0.981 | 0.956 | 0.984 | 0.980 |
| lightgbm_monotonic | 0.989 | 0.996 | 0.993 | 0.983 | 0.992 | 0.905 | 0.961 | 0.974 |
| xgboost | 0.982 | 0.993 | 0.989 | 0.980 | 0.989 | 0.952 | 0.981 | 0.979 |
| xgboost_monotonic | 0.985 | 0.993 | 0.989 | 0.984 | 0.989 | 0.903 | 0.968 | 0.969 |
| histgb_monotonic_legacy10 | 0.975 | 0.964 | 0.931 | 0.967 | 0.940 | 0.916 | 0.894 | 0.816 |
| isolation_forest | 0.989 | 0.960 | 0.956 | 0.858 | 0.871 | 0.489 | 0.780 | 0.758 |

## Leave one attack type out (recall on the unseen type at 5% budget)
| model | collect | fake_care | phishing_link | qr_scam | replay | screenshare | simswap | stolen |
|---|---|---|---|---|---|---|---|---|
| histgb | 0.959 | 0.969 | 0.915 | 0.561 | 0.971 | 0.972 | 0.982 | 0.978 |
| histgb_monotonic | 0.959 | 0.931 | 0.852 | 0.518 | 0.956 | 0.977 | 0.975 | 0.993 |
| histgb_monotonic_legacy10 | 0.940 | 0.889 | 0.803 | 0.917 | 0.829 | 0.959 | 0.942 | 0.964 |
| isolation_forest | 0.855 | 0.804 | 0.802 | 0.543 | 0.964 | 0.838 | 0.985 | 0.967 |
| lightgbm | 0.959 | 0.963 | 0.877 | 0.522 | 0.971 | 0.969 | 0.985 | 0.978 |
| lightgbm_monotonic | 0.945 | 0.932 | 0.833 | 0.550 | 0.978 | 0.975 | 0.985 | 0.993 |
| logistic_regression | 0.833 | 0.908 | 0.791 | 0.427 | 0.909 | 0.950 | 0.942 | 0.967 |
| random_forest | 0.956 | 0.963 | 0.881 | 0.704 | 0.985 | 0.980 | 0.985 | 0.993 |
| rules_v1 | 0.485 | 0.610 | 0.375 | 0.496 | 0.960 | 0.906 | 1.000 | 0.953 |
| xgboost | 0.951 | 0.962 | 0.892 | 0.545 | 0.971 | 0.970 | 0.982 | 0.982 |
| xgboost_monotonic | 0.951 | 0.934 | 0.841 | 0.541 | 0.967 | 0.975 | 0.978 | 0.993 |

## Deployed system: model + rules floor (test seeds, sorted by validation AP)
`floor from N`: the rules override the model when their score is >= N points (0 = always the higher of the two).

| system | scenario | val_avg_precision | avg_precision | recall_at_1pct | recall_at_5pct | value_caught_at_5pct | monotonic_violation_rate | decision_lost_rate |
|---|---|---|---|---|---|---|---|---|
| lightgbm + rules floor from 70 | normal | 0.864 | 0.841 | 0.865 | 0.977 | 0.987 | 0.254 | 0.004 |
| histgb + rules floor from 70 | normal | 0.863 | 0.843 | 0.869 | 0.980 | 0.988 | 0.198 | 0.004 |
| xgboost + rules floor from 70 | normal | 0.861 | 0.838 | 0.860 | 0.976 | 0.987 | 0.225 | 0.004 |
| random_forest + rules floor from 70 | normal | 0.846 | 0.831 | 0.865 | 0.968 | 0.987 | 0.091 | 0.001 |
| lightgbm_monotonic + rules floor from 70 | normal | 0.825 | 0.808 | 0.815 | 0.963 | 0.988 | 0.000 | 0.000 |
| xgboost_monotonic + rules floor from 70 | normal | 0.822 | 0.808 | 0.816 | 0.962 | 0.988 | 0.000 | 0.000 |
| histgb_monotonic + rules floor from 70 | normal | 0.819 | 0.805 | 0.812 | 0.964 | 0.989 | 0.000 | 0.000 |
| lightgbm + rules floor from 50 | normal | 0.808 | 0.777 | 0.677 | 0.974 | 0.984 | 0.246 | 0.003 |
| histgb + rules floor from 50 | normal | 0.803 | 0.778 | 0.675 | 0.974 | 0.983 | 0.193 | 0.003 |
| xgboost + rules floor from 50 | normal | 0.801 | 0.772 | 0.668 | 0.969 | 0.981 | 0.220 | 0.003 |
| lightgbm_monotonic + rules floor from 50 | normal | 0.769 | 0.749 | 0.645 | 0.954 | 0.983 | 0.000 | 0.000 |
| random_forest + rules floor from 50 | normal | 0.768 | 0.747 | 0.628 | 0.964 | 0.981 | 0.089 | 0.001 |
| xgboost_monotonic + rules floor from 50 | normal | 0.762 | 0.749 | 0.646 | 0.953 | 0.982 | 0.000 | 0.000 |
| histgb_monotonic + rules floor from 50 | normal | 0.759 | 0.744 | 0.643 | 0.957 | 0.985 | 0.000 | 0.000 |
| lightgbm + rules floor from 0 | normal | 0.756 | 0.715 | 0.677 | 0.827 | 0.939 | 0.005 | 0.000 |
| histgb + rules floor from 0 | normal | 0.750 | 0.716 | 0.675 | 0.830 | 0.940 | 0.004 | 0.000 |
| xgboost + rules floor from 0 | normal | 0.746 | 0.709 | 0.668 | 0.822 | 0.939 | 0.006 | 0.000 |
| lightgbm_monotonic + rules floor from 0 | normal | 0.711 | 0.685 | 0.645 | 0.796 | 0.927 | 0.000 | 0.000 |
| random_forest + rules floor from 0 | normal | 0.704 | 0.674 | 0.628 | 0.806 | 0.931 | 0.012 | 0.000 |
| xgboost_monotonic + rules floor from 0 | normal | 0.704 | 0.686 | 0.646 | 0.798 | 0.926 | 0.000 | 0.000 |
| logistic_regression + rules floor from 70 | normal | 0.700 | 0.691 | 0.715 | 0.912 | 0.955 | 0.110 | 0.001 |
| histgb_monotonic + rules floor from 0 | normal | 0.700 | 0.679 | 0.643 | 0.796 | 0.927 | 0.000 | 0.000 |
| logistic_regression + rules floor from 50 | normal | 0.624 | 0.621 | 0.512 | 0.900 | 0.949 | 0.105 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 70 | normal | 0.599 | 0.602 | 0.524 | 0.909 | 0.972 | 0.000 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 50 | normal | 0.562 | 0.564 | 0.462 | 0.897 | 0.967 | 0.000 | 0.000 |
| logistic_regression + rules floor from 0 | normal | 0.553 | 0.553 | 0.512 | 0.722 | 0.899 | 0.001 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 0 | normal | 0.500 | 0.498 | 0.462 | 0.652 | 0.871 | 0.000 | 0.000 |
| lightgbm + rules floor from 70 | evasive | 0.864 | 0.342 | 0.393 | 0.805 | 0.840 | 0.254 | 0.004 |
| histgb + rules floor from 70 | evasive | 0.863 | 0.321 | 0.370 | 0.798 | 0.838 | 0.198 | 0.004 |
| xgboost + rules floor from 70 | evasive | 0.861 | 0.315 | 0.373 | 0.797 | 0.834 | 0.225 | 0.004 |
| random_forest + rules floor from 70 | evasive | 0.846 | 0.292 | 0.347 | 0.740 | 0.807 | 0.091 | 0.001 |
| lightgbm_monotonic + rules floor from 70 | evasive | 0.825 | 0.276 | 0.304 | 0.678 | 0.746 | 0.000 | 0.000 |
| xgboost_monotonic + rules floor from 70 | evasive | 0.822 | 0.251 | 0.288 | 0.669 | 0.736 | 0.000 | 0.000 |
| histgb_monotonic + rules floor from 70 | evasive | 0.819 | 0.253 | 0.286 | 0.688 | 0.756 | 0.000 | 0.000 |
| lightgbm + rules floor from 50 | evasive | 0.808 | 0.258 | 0.162 | 0.771 | 0.810 | 0.246 | 0.003 |
| histgb + rules floor from 50 | evasive | 0.803 | 0.242 | 0.160 | 0.757 | 0.805 | 0.193 | 0.003 |
| xgboost + rules floor from 50 | evasive | 0.801 | 0.235 | 0.151 | 0.759 | 0.799 | 0.220 | 0.003 |
| lightgbm_monotonic + rules floor from 50 | evasive | 0.769 | 0.225 | 0.154 | 0.648 | 0.716 | 0.000 | 0.000 |
| random_forest + rules floor from 50 | evasive | 0.768 | 0.209 | 0.131 | 0.708 | 0.779 | 0.089 | 0.001 |
| xgboost_monotonic + rules floor from 50 | evasive | 0.762 | 0.201 | 0.142 | 0.634 | 0.698 | 0.000 | 0.000 |
| histgb_monotonic + rules floor from 50 | evasive | 0.759 | 0.202 | 0.135 | 0.659 | 0.718 | 0.000 | 0.000 |
| lightgbm + rules floor from 0 | evasive | 0.756 | 0.154 | 0.162 | 0.326 | 0.352 | 0.005 | 0.000 |
| histgb + rules floor from 0 | evasive | 0.750 | 0.139 | 0.160 | 0.323 | 0.352 | 0.004 | 0.000 |
| xgboost + rules floor from 0 | evasive | 0.746 | 0.134 | 0.151 | 0.319 | 0.341 | 0.006 | 0.000 |
| lightgbm_monotonic + rules floor from 0 | evasive | 0.711 | 0.147 | 0.154 | 0.309 | 0.334 | 0.000 | 0.000 |
| random_forest + rules floor from 0 | evasive | 0.704 | 0.118 | 0.131 | 0.300 | 0.325 | 0.012 | 0.000 |
| xgboost_monotonic + rules floor from 0 | evasive | 0.704 | 0.124 | 0.142 | 0.305 | 0.330 | 0.000 | 0.000 |
| logistic_regression + rules floor from 70 | evasive | 0.700 | 0.228 | 0.278 | 0.613 | 0.636 | 0.110 | 0.001 |
| histgb_monotonic + rules floor from 0 | evasive | 0.700 | 0.121 | 0.135 | 0.307 | 0.331 | 0.000 | 0.000 |
| logistic_regression + rules floor from 50 | evasive | 0.624 | 0.190 | 0.147 | 0.592 | 0.612 | 0.105 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 70 | evasive | 0.599 | 0.192 | 0.204 | 0.625 | 0.726 | 0.000 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 50 | evasive | 0.562 | 0.159 | 0.130 | 0.575 | 0.673 | 0.000 | 0.000 |
| logistic_regression + rules floor from 0 | evasive | 0.553 | 0.129 | 0.147 | 0.306 | 0.323 | 0.001 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 0 | evasive | 0.500 | 0.104 | 0.130 | 0.288 | 0.302 | 0.000 | 0.000 |

## Winner calibration on test (isotonic, fitted on validation)
Brier raw 0.00535 -> calibrated 0.00534

| bin | rows | mean_predicted | observed_attack_rate |
|---|---|---|---|
| 0.00-0.01 | 280428 | 0.000 | 0.000 |
| 0.01-0.05 | 14697 | 0.022 | 0.027 |
| 0.05-0.10 | 1515 | 0.073 | 0.084 |
| 0.10-0.20 | 2787 | 0.155 | 0.168 |
| 0.20-0.40 | 1456 | 0.266 | 0.262 |
| 0.40-0.60 | 378 | 0.446 | 0.410 |
| 0.60-0.80 | 791 | 0.659 | 0.689 |
| 0.80-1.00 | 2518 | 0.960 | 0.952 |

## Hand-written scenarios (risk x 100)
| preset | expected | rules_v1 | logistic_regression | random_forest | histgb | histgb_monotonic | lightgbm | lightgbm_monotonic | xgboost | xgboost_monotonic | histgb_monotonic_legacy10 | isolation_forest |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Chai stall | legit | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 13 |
| Genuine bill payment link | legit | 25 | 4 | 8 | 7 | 8 | 7 | 13 | 7 | 9 | 8 | 41 |
| Rent to known landlord | legit | 25 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 28 |
| Deposit to new genuine payee | legit | 40 | 5 | 1 | 0 | 1 | 0 | 1 | 0 | 2 | 15 | 43 |
| Traveller paying a hotel | legit | 55 | 1 | 3 | 1 | 2 | 1 | 3 | 1 | 3 | 16 | 54 |
| New phone, normal payment | legit | 30 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 26 |
| SIM-swap fraud | attack | 100 | 100 | 87 | 87 | 100 | 97 | 100 | 98 | 100 | 97 | 86 |
| Screen-share scam | attack | 70 | 95 | 69 | 27 | 100 | 62 | 100 | 68 | 100 | 95 | 62 |
| Stolen phone | attack | 65 | 99 | 82 | 99 | 100 | 98 | 100 | 98 | 100 | 93 | 74 |
| Stolen phone, careful thief | attack | 45 | 86 | 75 | 85 | 93 | 92 | 95 | 93 | 94 | 16 | 55 |
| Fake merchant collect request | attack | 60 | 95 | 97 | 98 | 99 | 98 | 100 | 99 | 100 | 90 | 66 |
| QR 'scan to receive' scam | attack | 25 | 18 | 90 | 97 | 93 | 96 | 95 | 99 | 96 | 15 | 45 |
| Fake customer care | attack | 55 | 82 | 94 | 97 | 100 | 95 | 100 | 94 | 99 | 87 | 54 |
| Phishing link (fake KYC SMS) | attack | 25 | 37 | 93 | 96 | 97 | 96 | 99 | 98 | 97 | 15 | 47 |
