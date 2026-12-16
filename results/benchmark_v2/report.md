# Model benchmark on synthetic data v2

All rows are synthetic (configs/data/v2.yaml). These numbers compare models under the simulator's assumptions; they are not real-world fraud rates.

- Winner (selected on validation seeds only): **histgb_monotonic** with the rules floor from 70 points
- Rule: best never-lowers-risk system.
- Best system of any kind on validation: histgb + rules floor from 70 (0.024 average precision higher). It is not eligible because adding a risk signal can lower its score, which a live demo or an attacker can expose.
- Test attack share: 1.50%; rows: {'train': 304570, 'validation': 121828, 'test': 304570}
- Seeds: train [1, 2, 3, 4, 5], validation [11, 12], test [101, 102, 103, 104, 105]
- Budget X% = threshold set on validation so X% of genuine payments get a check.
- monotonic_violation_rate: share of tests where switching a risk signal ON lowered the score at all. decision_lost_rate: share where that drop removed a 5%-budget flag (changed the decision).

## Test seeds, normal attacks (sorted by validation average precision)
| model | avg_precision | roc_auc | recall_at_1pct | recall_at_5pct | recall_takeover_at_5pct | recall_manipulation_at_5pct | value_caught_at_5pct | genuine_flagged_at_5pct | monotonic_violation_rate | decision_lost_rate | latency_ms_p50 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| histgb | 0.927 | 0.997 | 0.941 | 0.988 | 0.992 | 0.987 | 0.992 | 0.052 | 0.176 | 0.003 | 1.595 |
| lightgbm | 0.926 | 0.996 | 0.937 | 0.985 | 0.992 | 0.984 | 0.988 | 0.052 | 0.181 | 0.005 | 0.776 |
| xgboost | 0.925 | 0.996 | 0.937 | 0.986 | 0.988 | 0.986 | 0.991 | 0.053 | 0.186 | 0.004 | 1.263 |
| random_forest | 0.920 | 0.994 | 0.931 | 0.979 | 0.990 | 0.977 | 0.989 | 0.052 | 0.105 | 0.001 | 10.825 |
| histgb_monotonic | 0.902 | 0.995 | 0.908 | 0.978 | 0.989 | 0.975 | 0.991 | 0.051 | 0.000 | 0.000 | 1.859 |
| lightgbm_monotonic | 0.900 | 0.995 | 0.905 | 0.975 | 0.988 | 0.972 | 0.992 | 0.051 | 0.000 | 0.000 | 0.776 |
| xgboost_monotonic | 0.900 | 0.995 | 0.907 | 0.976 | 0.988 | 0.973 | 0.992 | 0.051 | 0.000 | 0.000 | 1.330 |
| logistic_regression | 0.819 | 0.989 | 0.818 | 0.946 | 0.981 | 0.938 | 0.971 | 0.048 | 0.148 | 0.001 | 0.833 |
| histgb_monotonic_legacy10 | 0.719 | 0.986 | 0.651 | 0.930 | 0.962 | 0.922 | 0.969 | 0.047 | 0.000 | 0.000 | 1.648 |
| isolation_forest | 0.623 | 0.972 | 0.644 | 0.852 | 0.977 | 0.824 | 0.935 | 0.050 | 0.009 | 0.000 | 10.752 |
| rules_v1 | 0.451 | 0.955 | 0.450 | 0.701 | 0.961 | 0.644 | 0.884 | 0.043 | 0.000 | 0.000 | 0.027 |

## Test seeds, fully evasive attacks
| model | avg_precision | roc_auc | recall_at_1pct | recall_at_5pct | recall_takeover_at_5pct | recall_manipulation_at_5pct | value_caught_at_5pct | genuine_flagged_at_5pct | monotonic_violation_rate | decision_lost_rate | latency_ms_p50 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| histgb | 0.359 | 0.960 | 0.441 | 0.796 | 0.744 | 0.807 | 0.843 | 0.052 | 0.176 | 0.003 | 1.595 |
| lightgbm | 0.366 | 0.955 | 0.440 | 0.791 | 0.793 | 0.790 | 0.834 | 0.052 | 0.181 | 0.005 | 0.776 |
| xgboost | 0.347 | 0.953 | 0.425 | 0.787 | 0.756 | 0.794 | 0.828 | 0.053 | 0.186 | 0.004 | 1.263 |
| random_forest | 0.323 | 0.935 | 0.404 | 0.735 | 0.822 | 0.716 | 0.805 | 0.052 | 0.105 | 0.001 | 10.825 |
| histgb_monotonic | 0.267 | 0.949 | 0.353 | 0.688 | 0.687 | 0.688 | 0.753 | 0.051 | 0.000 | 0.000 | 1.859 |
| lightgbm_monotonic | 0.283 | 0.948 | 0.352 | 0.682 | 0.712 | 0.675 | 0.744 | 0.051 | 0.000 | 0.000 | 0.776 |
| xgboost_monotonic | 0.269 | 0.949 | 0.343 | 0.684 | 0.710 | 0.679 | 0.751 | 0.051 | 0.000 | 0.000 | 1.330 |
| logistic_regression | 0.234 | 0.935 | 0.275 | 0.616 | 0.640 | 0.611 | 0.637 | 0.048 | 0.148 | 0.001 | 0.833 |
| histgb_monotonic_legacy10 | 0.204 | 0.939 | 0.185 | 0.644 | 0.664 | 0.639 | 0.732 | 0.047 | 0.000 | 0.000 | 1.648 |
| isolation_forest | 0.100 | 0.859 | 0.136 | 0.354 | 0.584 | 0.304 | 0.397 | 0.050 | 0.009 | 0.000 | 10.752 |
| rules_v1 | 0.114 | 0.869 | 0.156 | 0.285 | 0.656 | 0.203 | 0.290 | 0.043 | 0.000 | 0.000 | 0.027 |

## Recall per attack type at 5% budget (normal)
| model | simswap | stolen | replay | screenshare | collect | qr_scam | fake_care | phishing_link |
|---|---|---|---|---|---|---|---|---|
| rules_v1 | 1.000 | 0.931 | 0.953 | 0.930 | 0.515 | 0.637 | 0.668 | 0.476 |
| logistic_regression | 0.985 | 0.978 | 0.978 | 0.980 | 0.956 | 0.871 | 0.953 | 0.953 |
| random_forest | 0.993 | 0.993 | 0.985 | 0.991 | 0.981 | 0.951 | 0.984 | 0.984 |
| histgb | 0.989 | 0.996 | 0.989 | 0.992 | 0.986 | 0.976 | 0.992 | 0.991 |
| histgb_monotonic | 0.993 | 0.993 | 0.982 | 0.992 | 0.989 | 0.941 | 0.979 | 0.988 |
| lightgbm | 0.989 | 1.000 | 0.985 | 0.991 | 0.986 | 0.967 | 0.991 | 0.988 |
| lightgbm_monotonic | 0.993 | 0.989 | 0.982 | 0.989 | 0.978 | 0.941 | 0.975 | 0.987 |
| xgboost | 0.985 | 0.996 | 0.982 | 0.991 | 0.986 | 0.972 | 0.992 | 0.990 |
| xgboost_monotonic | 0.993 | 0.989 | 0.982 | 0.992 | 0.981 | 0.939 | 0.979 | 0.985 |
| histgb_monotonic_legacy10 | 0.982 | 0.960 | 0.945 | 0.988 | 0.937 | 0.946 | 0.918 | 0.851 |
| isolation_forest | 0.993 | 0.971 | 0.967 | 0.892 | 0.904 | 0.696 | 0.825 | 0.873 |

## Leave one attack type out (recall on the unseen type at 5% budget)
| model | collect | fake_care | phishing_link | qr_scam | replay | screenshare | simswap | stolen |
|---|---|---|---|---|---|---|---|---|
| histgb | 0.973 | 0.984 | 0.958 | 0.871 | 0.967 | 0.986 | 0.985 | 0.993 |
| histgb_monotonic | 0.975 | 0.960 | 0.936 | 0.848 | 0.971 | 0.991 | 0.985 | 0.985 |
| histgb_monotonic_legacy10 | 0.937 | 0.915 | 0.855 | 0.951 | 0.847 | 0.978 | 0.982 | 0.960 |
| isolation_forest | 0.879 | 0.859 | 0.860 | 0.672 | 0.975 | 0.903 | 0.993 | 0.967 |
| lightgbm | 0.973 | 0.977 | 0.951 | 0.860 | 0.971 | 0.981 | 0.989 | 0.993 |
| lightgbm_monotonic | 0.964 | 0.956 | 0.942 | 0.835 | 0.978 | 0.986 | 0.985 | 0.985 |
| logistic_regression | 0.852 | 0.920 | 0.834 | 0.699 | 0.935 | 0.977 | 0.971 | 0.978 |
| random_forest | 0.973 | 0.967 | 0.940 | 0.885 | 0.985 | 0.991 | 0.993 | 0.989 |
| rules_v1 | 0.515 | 0.668 | 0.476 | 0.637 | 0.953 | 0.930 | 1.000 | 0.931 |
| xgboost | 0.967 | 0.979 | 0.949 | 0.862 | 0.975 | 0.986 | 0.985 | 0.982 |
| xgboost_monotonic | 0.970 | 0.953 | 0.944 | 0.842 | 0.975 | 0.986 | 0.982 | 0.985 |

## Deployed system: model + rules floor (test seeds, sorted by validation AP)
`floor from N`: the rules override the model when their score is >= N points (0 = always the higher of the two).

| system | scenario | val_avg_precision | avg_precision | recall_at_1pct | recall_at_5pct | value_caught_at_5pct | monotonic_violation_rate | decision_lost_rate |
|---|---|---|---|---|---|---|---|---|
| histgb + rules floor from 70 | normal | 0.914 | 0.915 | 0.931 | 0.988 | 0.992 | 0.175 | 0.003 |
| lightgbm + rules floor from 70 | normal | 0.913 | 0.914 | 0.930 | 0.985 | 0.987 | 0.180 | 0.005 |
| xgboost + rules floor from 70 | normal | 0.912 | 0.913 | 0.929 | 0.986 | 0.991 | 0.184 | 0.004 |
| random_forest + rules floor from 70 | normal | 0.901 | 0.902 | 0.925 | 0.979 | 0.989 | 0.103 | 0.001 |
| histgb_monotonic + rules floor from 70 | normal | 0.889 | 0.889 | 0.900 | 0.977 | 0.990 | 0.000 | 0.000 |
| lightgbm_monotonic + rules floor from 70 | normal | 0.889 | 0.887 | 0.900 | 0.975 | 0.992 | 0.000 | 0.000 |
| xgboost_monotonic + rules floor from 70 | normal | 0.888 | 0.888 | 0.900 | 0.974 | 0.990 | 0.000 | 0.000 |
| histgb + rules floor from 50 | normal | 0.875 | 0.877 | 0.804 | 0.983 | 0.988 | 0.169 | 0.003 |
| lightgbm + rules floor from 50 | normal | 0.874 | 0.877 | 0.807 | 0.982 | 0.987 | 0.174 | 0.004 |
| xgboost + rules floor from 50 | normal | 0.872 | 0.875 | 0.803 | 0.984 | 0.989 | 0.179 | 0.003 |
| random_forest + rules floor from 50 | normal | 0.857 | 0.857 | 0.778 | 0.977 | 0.987 | 0.101 | 0.001 |
| xgboost_monotonic + rules floor from 50 | normal | 0.853 | 0.849 | 0.774 | 0.972 | 0.988 | 0.000 | 0.000 |
| histgb_monotonic + rules floor from 50 | normal | 0.851 | 0.848 | 0.769 | 0.975 | 0.988 | 0.000 | 0.000 |
| lightgbm_monotonic + rules floor from 50 | normal | 0.850 | 0.848 | 0.774 | 0.971 | 0.988 | 0.000 | 0.000 |
| histgb + rules floor from 0 | normal | 0.832 | 0.833 | 0.804 | 0.889 | 0.960 | 0.004 | 0.000 |
| lightgbm + rules floor from 0 | normal | 0.831 | 0.833 | 0.807 | 0.887 | 0.961 | 0.006 | 0.000 |
| xgboost + rules floor from 0 | normal | 0.829 | 0.831 | 0.803 | 0.882 | 0.962 | 0.009 | 0.000 |
| random_forest + rules floor from 0 | normal | 0.812 | 0.809 | 0.778 | 0.879 | 0.958 | 0.013 | 0.000 |
| xgboost_monotonic + rules floor from 0 | normal | 0.812 | 0.803 | 0.774 | 0.869 | 0.953 | 0.000 | 0.000 |
| histgb_monotonic + rules floor from 0 | normal | 0.810 | 0.801 | 0.769 | 0.866 | 0.951 | 0.000 | 0.000 |
| lightgbm_monotonic + rules floor from 0 | normal | 0.808 | 0.802 | 0.774 | 0.867 | 0.952 | 0.000 | 0.000 |
| logistic_regression + rules floor from 70 | normal | 0.781 | 0.802 | 0.811 | 0.946 | 0.971 | 0.147 | 0.001 |
| logistic_regression + rules floor from 50 | normal | 0.718 | 0.744 | 0.639 | 0.942 | 0.968 | 0.142 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 70 | normal | 0.687 | 0.710 | 0.653 | 0.930 | 0.969 | 0.000 | 0.000 |
| logistic_regression + rules floor from 0 | normal | 0.658 | 0.685 | 0.639 | 0.798 | 0.921 | 0.001 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 50 | normal | 0.654 | 0.679 | 0.596 | 0.928 | 0.969 | 0.000 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 0 | normal | 0.595 | 0.625 | 0.596 | 0.735 | 0.897 | 0.000 | 0.000 |
| histgb + rules floor from 70 | evasive | 0.914 | 0.333 | 0.421 | 0.792 | 0.839 | 0.175 | 0.003 |
| lightgbm + rules floor from 70 | evasive | 0.913 | 0.337 | 0.415 | 0.786 | 0.830 | 0.180 | 0.005 |
| xgboost + rules floor from 70 | evasive | 0.912 | 0.324 | 0.406 | 0.784 | 0.825 | 0.184 | 0.004 |
| random_forest + rules floor from 70 | evasive | 0.901 | 0.296 | 0.389 | 0.734 | 0.802 | 0.103 | 0.001 |
| histgb_monotonic + rules floor from 70 | evasive | 0.889 | 0.261 | 0.341 | 0.684 | 0.750 | 0.000 | 0.000 |
| lightgbm_monotonic + rules floor from 70 | evasive | 0.889 | 0.269 | 0.342 | 0.681 | 0.743 | 0.000 | 0.000 |
| xgboost_monotonic + rules floor from 70 | evasive | 0.888 | 0.261 | 0.330 | 0.682 | 0.749 | 0.000 | 0.000 |
| histgb + rules floor from 50 | evasive | 0.875 | 0.249 | 0.158 | 0.759 | 0.807 | 0.169 | 0.003 |
| lightgbm + rules floor from 50 | evasive | 0.874 | 0.253 | 0.160 | 0.755 | 0.800 | 0.174 | 0.004 |
| xgboost + rules floor from 50 | evasive | 0.872 | 0.243 | 0.150 | 0.756 | 0.800 | 0.179 | 0.003 |
| random_forest + rules floor from 50 | evasive | 0.857 | 0.210 | 0.125 | 0.711 | 0.779 | 0.101 | 0.001 |
| xgboost_monotonic + rules floor from 50 | evasive | 0.853 | 0.203 | 0.129 | 0.656 | 0.724 | 0.000 | 0.000 |
| histgb_monotonic + rules floor from 50 | evasive | 0.851 | 0.202 | 0.125 | 0.657 | 0.722 | 0.000 | 0.000 |
| lightgbm_monotonic + rules floor from 50 | evasive | 0.850 | 0.208 | 0.131 | 0.653 | 0.714 | 0.000 | 0.000 |
| histgb + rules floor from 0 | evasive | 0.832 | 0.140 | 0.158 | 0.304 | 0.321 | 0.004 | 0.000 |
| lightgbm + rules floor from 0 | evasive | 0.831 | 0.150 | 0.160 | 0.305 | 0.323 | 0.006 | 0.000 |
| xgboost + rules floor from 0 | evasive | 0.829 | 0.140 | 0.150 | 0.302 | 0.316 | 0.009 | 0.000 |
| random_forest + rules floor from 0 | evasive | 0.812 | 0.118 | 0.125 | 0.295 | 0.307 | 0.013 | 0.000 |
| xgboost_monotonic + rules floor from 0 | evasive | 0.812 | 0.117 | 0.129 | 0.291 | 0.302 | 0.000 | 0.000 |
| histgb_monotonic + rules floor from 0 | evasive | 0.810 | 0.115 | 0.125 | 0.293 | 0.306 | 0.000 | 0.000 |
| lightgbm_monotonic + rules floor from 0 | evasive | 0.808 | 0.124 | 0.131 | 0.295 | 0.309 | 0.000 | 0.000 |
| logistic_regression + rules floor from 70 | evasive | 0.781 | 0.235 | 0.275 | 0.613 | 0.633 | 0.147 | 0.001 |
| logistic_regression + rules floor from 50 | evasive | 0.718 | 0.198 | 0.143 | 0.586 | 0.611 | 0.142 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 70 | evasive | 0.687 | 0.204 | 0.203 | 0.648 | 0.734 | 0.000 | 0.000 |
| logistic_regression + rules floor from 0 | evasive | 0.658 | 0.135 | 0.143 | 0.298 | 0.303 | 0.001 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 50 | evasive | 0.654 | 0.175 | 0.129 | 0.630 | 0.720 | 0.000 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 0 | evasive | 0.595 | 0.115 | 0.129 | 0.285 | 0.290 | 0.000 | 0.000 |

## Winner calibration on test (isotonic, fitted on validation)
Brier raw 0.00365 -> calibrated 0.00364

| bin | rows | mean_predicted | observed_attack_rate |
|---|---|---|---|
| 0.00-0.01 | 285037 | 0.000 | 0.000 |
| 0.01-0.05 | 10535 | 0.020 | 0.019 |
| 0.05-0.10 | 2248 | 0.067 | 0.073 |
| 0.10-0.20 | 2025 | 0.127 | 0.135 |
| 0.20-0.40 | 712 | 0.244 | 0.278 |
| 0.40-0.60 | 181 | 0.489 | 0.519 |
| 0.60-0.80 | 492 | 0.728 | 0.693 |
| 0.80-1.00 | 3340 | 0.968 | 0.956 |

## Hand-written scenarios (risk x 100)
| preset | expected | rules_v1 | logistic_regression | random_forest | histgb | histgb_monotonic | lightgbm | lightgbm_monotonic | xgboost | xgboost_monotonic | histgb_monotonic_legacy10 | isolation_forest |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Chai stall | legit | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 14 |
| Genuine bill payment link | legit | 25 | 2 | 14 | 15 | 11 | 9 | 10 | 9 | 7 | 8 | 42 |
| Rent to known landlord | legit | 25 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 28 |
| Deposit to new genuine payee | legit | 40 | 3 | 1 | 0 | 1 | 0 | 2 | 0 | 2 | 14 | 42 |
| Traveller paying a hotel | legit | 55 | 1 | 2 | 0 | 2 | 0 | 2 | 1 | 2 | 14 | 52 |
| New phone, normal payment | legit | 30 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 28 |
| SIM-swap fraud | attack | 100 | 100 | 87 | 88 | 100 | 94 | 100 | 99 | 100 | 96 | 86 |
| Screen-share scam | attack | 70 | 98 | 58 | 18 | 99 | 12 | 100 | 20 | 100 | 90 | 58 |
| Stolen phone | attack | 65 | 99 | 85 | 84 | 100 | 85 | 100 | 97 | 100 | 92 | 71 |
| Stolen phone, careful thief | attack | 45 | 75 | 74 | 59 | 75 | 43 | 83 | 55 | 79 | 14 | 56 |
| Fake merchant collect request | attack | 60 | 98 | 96 | 97 | 99 | 98 | 100 | 98 | 100 | 96 | 65 |
| QR 'scan to receive' scam | attack | 25 | 29 | 91 | 92 | 88 | 92 | 84 | 93 | 88 | 14 | 46 |
| Fake customer care | attack | 55 | 90 | 91 | 96 | 99 | 96 | 100 | 97 | 100 | 85 | 53 |
| Phishing link (fake KYC SMS) | attack | 25 | 48 | 95 | 94 | 95 | 98 | 98 | 98 | 97 | 14 | 50 |
