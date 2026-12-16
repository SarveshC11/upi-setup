# Model benchmark on synthetic data v2

All rows are synthetic (configs/data/v2.yaml). These numbers compare models under the simulator's assumptions; they are not real-world fraud rates.

- Winner (selected on validation seeds only): **histgb_monotonic** with the rules floor from 70 points
- Rule: best never-lowers-risk system.
- Best system of any kind on validation: histgb + rules floor from 70 (0.030 average precision higher). It is not eligible because adding a risk signal can lower its score, which a live demo or an attacker can expose.
- Test attack share: 1.50%; rows: {'train': 304570, 'validation': 121828, 'test': 304570}
- Seeds: train [1, 2, 3, 4, 5], validation [11, 12], test [101, 102, 103, 104, 105]
- Budget X% = threshold set on validation so X% of genuine payments get a check.
- monotonic_violation_rate: share of tests where switching a risk signal ON lowered the score at all. decision_lost_rate: share where that drop removed a 5%-budget flag (changed the decision).

## Test seeds, normal attacks (sorted by validation average precision)
| model | avg_precision | roc_auc | recall_at_1pct | recall_at_5pct | recall_takeover_at_5pct | recall_manipulation_at_5pct | value_caught_at_5pct | genuine_flagged_at_5pct | monotonic_violation_rate | decision_lost_rate | latency_ms_p50 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| lightgbm | 0.935 | 0.997 | 0.948 | 0.992 | 0.999 | 0.990 | 0.994 | 0.052 | 0.170 | 0.004 | 0.759 |
| xgboost | 0.933 | 0.997 | 0.946 | 0.990 | 0.998 | 0.989 | 0.994 | 0.051 | 0.153 | 0.004 | 1.282 |
| histgb | 0.934 | 0.998 | 0.946 | 0.991 | 0.995 | 0.990 | 0.992 | 0.052 | 0.171 | 0.003 | 1.446 |
| random_forest | 0.930 | 0.997 | 0.941 | 0.988 | 0.998 | 0.986 | 0.991 | 0.052 | 0.102 | 0.001 | 10.616 |
| histgb_monotonic | 0.910 | 0.996 | 0.918 | 0.984 | 0.992 | 0.983 | 0.995 | 0.050 | 0.000 | 0.000 | 1.722 |
| lightgbm_monotonic | 0.909 | 0.996 | 0.917 | 0.982 | 0.993 | 0.980 | 0.991 | 0.050 | 0.000 | 0.000 | 0.788 |
| xgboost_monotonic | 0.907 | 0.996 | 0.919 | 0.982 | 0.993 | 0.979 | 0.991 | 0.050 | 0.000 | 0.000 | 1.340 |
| logistic_regression | 0.819 | 0.990 | 0.822 | 0.950 | 0.977 | 0.944 | 0.976 | 0.048 | 0.148 | 0.001 | 0.761 |
| histgb_monotonic_legacy10 | 0.709 | 0.987 | 0.632 | 0.931 | 0.967 | 0.923 | 0.970 | 0.043 | 0.000 | 0.000 | 1.786 |
| isolation_forest | 0.619 | 0.972 | 0.629 | 0.851 | 0.981 | 0.822 | 0.934 | 0.049 | 0.009 | 0.000 | 10.892 |
| rules_v1 | 0.444 | 0.956 | 0.443 | 0.695 | 0.967 | 0.636 | 0.878 | 0.043 | 0.000 | 0.000 | 0.028 |

## Test seeds, fully evasive attacks
| model | avg_precision | roc_auc | recall_at_1pct | recall_at_5pct | recall_takeover_at_5pct | recall_manipulation_at_5pct | value_caught_at_5pct | genuine_flagged_at_5pct | monotonic_violation_rate | decision_lost_rate | latency_ms_p50 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| lightgbm | 0.396 | 0.964 | 0.467 | 0.832 | 0.785 | 0.842 | 0.870 | 0.052 | 0.170 | 0.004 | 0.759 |
| xgboost | 0.371 | 0.963 | 0.451 | 0.819 | 0.752 | 0.834 | 0.857 | 0.051 | 0.153 | 0.004 | 1.282 |
| histgb | 0.387 | 0.967 | 0.470 | 0.833 | 0.754 | 0.850 | 0.869 | 0.052 | 0.171 | 0.003 | 1.446 |
| random_forest | 0.347 | 0.943 | 0.443 | 0.758 | 0.830 | 0.743 | 0.836 | 0.052 | 0.102 | 0.001 | 10.616 |
| histgb_monotonic | 0.290 | 0.954 | 0.367 | 0.711 | 0.670 | 0.719 | 0.774 | 0.050 | 0.000 | 0.000 | 1.722 |
| lightgbm_monotonic | 0.290 | 0.951 | 0.351 | 0.699 | 0.713 | 0.696 | 0.765 | 0.050 | 0.000 | 0.000 | 0.788 |
| xgboost_monotonic | 0.283 | 0.953 | 0.352 | 0.707 | 0.708 | 0.707 | 0.772 | 0.050 | 0.000 | 0.000 | 1.340 |
| logistic_regression | 0.227 | 0.937 | 0.255 | 0.627 | 0.621 | 0.628 | 0.646 | 0.048 | 0.148 | 0.001 | 0.761 |
| histgb_monotonic_legacy10 | 0.212 | 0.940 | 0.180 | 0.631 | 0.657 | 0.625 | 0.729 | 0.043 | 0.000 | 0.000 | 1.786 |
| isolation_forest | 0.102 | 0.859 | 0.139 | 0.348 | 0.584 | 0.296 | 0.385 | 0.049 | 0.009 | 0.000 | 10.892 |
| rules_v1 | 0.114 | 0.869 | 0.156 | 0.285 | 0.656 | 0.203 | 0.298 | 0.043 | 0.000 | 0.000 | 0.028 |

## Recall per attack type at 5% budget (normal)
| model | simswap | stolen | replay | screenshare | collect | qr_scam | fake_care | phishing_link |
|---|---|---|---|---|---|---|---|---|
| rules_v1 | 1.000 | 0.945 | 0.956 | 0.925 | 0.597 | 0.638 | 0.656 | 0.424 |
| logistic_regression | 0.985 | 0.975 | 0.971 | 0.970 | 0.948 | 0.886 | 0.963 | 0.965 |
| random_forest | 0.996 | 0.996 | 1.000 | 0.992 | 0.989 | 0.973 | 0.989 | 0.989 |
| histgb | 0.989 | 0.996 | 1.000 | 0.994 | 0.995 | 0.980 | 0.993 | 0.992 |
| histgb_monotonic | 0.985 | 0.993 | 0.996 | 0.989 | 0.997 | 0.963 | 0.985 | 0.990 |
| lightgbm | 0.996 | 1.000 | 1.000 | 0.992 | 0.995 | 0.980 | 0.995 | 0.993 |
| lightgbm_monotonic | 0.989 | 0.993 | 0.996 | 0.986 | 0.992 | 0.958 | 0.983 | 0.989 |
| xgboost | 0.993 | 1.000 | 1.000 | 0.992 | 0.989 | 0.979 | 0.991 | 0.992 |
| xgboost_monotonic | 0.985 | 0.996 | 0.996 | 0.983 | 0.992 | 0.955 | 0.985 | 0.990 |
| histgb_monotonic_legacy10 | 0.978 | 0.971 | 0.953 | 0.972 | 0.956 | 0.948 | 0.920 | 0.853 |
| isolation_forest | 0.993 | 0.975 | 0.975 | 0.880 | 0.918 | 0.697 | 0.825 | 0.867 |

## Leave one attack type out (recall on the unseen type at 5% budget)
| model | collect | fake_care | phishing_link | qr_scam | replay | screenshare | simswap | stolen |
|---|---|---|---|---|---|---|---|---|
| histgb | 0.978 | 0.984 | 0.965 | 0.811 | 0.975 | 0.984 | 0.989 | 0.993 |
| histgb_monotonic | 0.962 | 0.962 | 0.951 | 0.804 | 0.971 | 0.986 | 0.982 | 0.993 |
| histgb_monotonic_legacy10 | 0.967 | 0.939 | 0.852 | 0.951 | 0.829 | 0.967 | 0.964 | 0.971 |
| isolation_forest | 0.896 | 0.868 | 0.835 | 0.675 | 0.978 | 0.877 | 0.996 | 0.967 |
| lightgbm | 0.940 | 0.980 | 0.960 | 0.833 | 0.989 | 0.988 | 0.989 | 0.996 |
| lightgbm_monotonic | 0.942 | 0.961 | 0.945 | 0.831 | 0.978 | 0.981 | 0.985 | 0.993 |
| logistic_regression | 0.830 | 0.953 | 0.843 | 0.708 | 0.920 | 0.958 | 0.931 | 0.975 |
| random_forest | 0.964 | 0.977 | 0.947 | 0.901 | 0.993 | 0.991 | 0.996 | 0.996 |
| rules_v1 | 0.597 | 0.656 | 0.424 | 0.638 | 0.956 | 0.925 | 1.000 | 0.945 |
| xgboost | 0.956 | 0.983 | 0.966 | 0.878 | 0.985 | 0.981 | 0.982 | 0.996 |
| xgboost_monotonic | 0.953 | 0.964 | 0.944 | 0.816 | 0.978 | 0.977 | 0.982 | 0.996 |

## Deployed system: model + rules floor (test seeds, sorted by validation AP)
`floor from N`: the rules override the model when their score is >= N points (0 = always the higher of the two).

| system | scenario | val_avg_precision | avg_precision | recall_at_1pct | recall_at_5pct | value_caught_at_5pct | monotonic_violation_rate | decision_lost_rate |
|---|---|---|---|---|---|---|---|---|
| histgb + rules floor from 70 | normal | 0.915 | 0.923 | 0.942 | 0.991 | 0.992 | 0.169 | 0.003 |
| lightgbm + rules floor from 70 | normal | 0.915 | 0.923 | 0.941 | 0.992 | 0.994 | 0.169 | 0.004 |
| xgboost + rules floor from 70 | normal | 0.915 | 0.922 | 0.940 | 0.990 | 0.993 | 0.151 | 0.004 |
| random_forest + rules floor from 70 | normal | 0.899 | 0.909 | 0.936 | 0.987 | 0.991 | 0.100 | 0.001 |
| histgb_monotonic + rules floor from 70 | normal | 0.885 | 0.896 | 0.911 | 0.984 | 0.993 | 0.000 | 0.000 |
| lightgbm_monotonic + rules floor from 70 | normal | 0.882 | 0.897 | 0.909 | 0.982 | 0.993 | 0.000 | 0.000 |
| xgboost_monotonic + rules floor from 70 | normal | 0.882 | 0.895 | 0.910 | 0.982 | 0.993 | 0.000 | 0.000 |
| histgb + rules floor from 50 | normal | 0.874 | 0.884 | 0.811 | 0.989 | 0.990 | 0.164 | 0.003 |
| lightgbm + rules floor from 50 | normal | 0.873 | 0.884 | 0.814 | 0.988 | 0.992 | 0.164 | 0.003 |
| xgboost + rules floor from 50 | normal | 0.870 | 0.882 | 0.806 | 0.989 | 0.993 | 0.146 | 0.003 |
| random_forest + rules floor from 50 | normal | 0.846 | 0.859 | 0.779 | 0.986 | 0.991 | 0.098 | 0.001 |
| xgboost_monotonic + rules floor from 50 | normal | 0.841 | 0.854 | 0.773 | 0.978 | 0.991 | 0.000 | 0.000 |
| lightgbm_monotonic + rules floor from 50 | normal | 0.840 | 0.855 | 0.774 | 0.979 | 0.991 | 0.000 | 0.000 |
| histgb_monotonic + rules floor from 50 | normal | 0.839 | 0.851 | 0.766 | 0.981 | 0.991 | 0.000 | 0.000 |
| histgb + rules floor from 0 | normal | 0.832 | 0.842 | 0.811 | 0.899 | 0.966 | 0.005 | 0.000 |
| lightgbm + rules floor from 0 | normal | 0.829 | 0.842 | 0.814 | 0.898 | 0.967 | 0.005 | 0.000 |
| xgboost + rules floor from 0 | normal | 0.825 | 0.837 | 0.806 | 0.893 | 0.965 | 0.005 | 0.000 |
| random_forest + rules floor from 0 | normal | 0.798 | 0.812 | 0.779 | 0.888 | 0.963 | 0.015 | 0.000 |
| xgboost_monotonic + rules floor from 0 | normal | 0.795 | 0.809 | 0.773 | 0.878 | 0.957 | 0.000 | 0.000 |
| lightgbm_monotonic + rules floor from 0 | normal | 0.793 | 0.810 | 0.774 | 0.878 | 0.957 | 0.000 | 0.000 |
| histgb_monotonic + rules floor from 0 | normal | 0.793 | 0.805 | 0.766 | 0.881 | 0.957 | 0.000 | 0.000 |
| logistic_regression + rules floor from 70 | normal | 0.780 | 0.800 | 0.817 | 0.951 | 0.976 | 0.147 | 0.001 |
| logistic_regression + rules floor from 50 | normal | 0.724 | 0.740 | 0.636 | 0.947 | 0.973 | 0.141 | 0.001 |
| histgb_monotonic_legacy10 + rules floor from 70 | normal | 0.680 | 0.697 | 0.637 | 0.931 | 0.970 | 0.000 | 0.000 |
| logistic_regression + rules floor from 0 | normal | 0.661 | 0.680 | 0.636 | 0.807 | 0.920 | 0.001 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 50 | normal | 0.651 | 0.665 | 0.577 | 0.933 | 0.970 | 0.000 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 0 | normal | 0.595 | 0.609 | 0.577 | 0.730 | 0.891 | 0.000 | 0.000 |
| histgb + rules floor from 70 | evasive | 0.915 | 0.361 | 0.457 | 0.828 | 0.865 | 0.169 | 0.003 |
| lightgbm + rules floor from 70 | evasive | 0.915 | 0.364 | 0.442 | 0.829 | 0.868 | 0.169 | 0.004 |
| xgboost + rules floor from 70 | evasive | 0.915 | 0.347 | 0.435 | 0.815 | 0.854 | 0.151 | 0.004 |
| random_forest + rules floor from 70 | evasive | 0.899 | 0.320 | 0.425 | 0.756 | 0.833 | 0.100 | 0.001 |
| histgb_monotonic + rules floor from 70 | evasive | 0.885 | 0.289 | 0.362 | 0.708 | 0.769 | 0.000 | 0.000 |
| lightgbm_monotonic + rules floor from 70 | evasive | 0.882 | 0.283 | 0.348 | 0.697 | 0.762 | 0.000 | 0.000 |
| xgboost_monotonic + rules floor from 70 | evasive | 0.882 | 0.280 | 0.341 | 0.705 | 0.770 | 0.000 | 0.000 |
| histgb + rules floor from 50 | evasive | 0.874 | 0.267 | 0.168 | 0.790 | 0.837 | 0.164 | 0.003 |
| lightgbm + rules floor from 50 | evasive | 0.873 | 0.270 | 0.169 | 0.798 | 0.840 | 0.164 | 0.003 |
| xgboost + rules floor from 50 | evasive | 0.870 | 0.256 | 0.152 | 0.786 | 0.833 | 0.146 | 0.003 |
| random_forest + rules floor from 50 | evasive | 0.846 | 0.220 | 0.115 | 0.732 | 0.810 | 0.098 | 0.001 |
| xgboost_monotonic + rules floor from 50 | evasive | 0.841 | 0.219 | 0.135 | 0.682 | 0.748 | 0.000 | 0.000 |
| lightgbm_monotonic + rules floor from 50 | evasive | 0.840 | 0.220 | 0.137 | 0.672 | 0.737 | 0.000 | 0.000 |
| histgb_monotonic + rules floor from 50 | evasive | 0.839 | 0.220 | 0.126 | 0.689 | 0.751 | 0.000 | 0.000 |
| histgb + rules floor from 0 | evasive | 0.832 | 0.149 | 0.168 | 0.327 | 0.360 | 0.005 | 0.000 |
| lightgbm + rules floor from 0 | evasive | 0.829 | 0.154 | 0.169 | 0.325 | 0.355 | 0.005 | 0.000 |
| xgboost + rules floor from 0 | evasive | 0.825 | 0.142 | 0.152 | 0.322 | 0.354 | 0.005 | 0.000 |
| random_forest + rules floor from 0 | evasive | 0.798 | 0.117 | 0.115 | 0.309 | 0.341 | 0.015 | 0.000 |
| xgboost_monotonic + rules floor from 0 | evasive | 0.795 | 0.128 | 0.135 | 0.306 | 0.331 | 0.000 | 0.000 |
| lightgbm_monotonic + rules floor from 0 | evasive | 0.793 | 0.131 | 0.137 | 0.309 | 0.336 | 0.000 | 0.000 |
| histgb_monotonic + rules floor from 0 | evasive | 0.793 | 0.125 | 0.126 | 0.310 | 0.335 | 0.000 | 0.000 |
| logistic_regression + rules floor from 70 | evasive | 0.780 | 0.235 | 0.261 | 0.625 | 0.645 | 0.147 | 0.001 |
| logistic_regression + rules floor from 50 | evasive | 0.724 | 0.200 | 0.140 | 0.606 | 0.630 | 0.141 | 0.001 |
| histgb_monotonic_legacy10 + rules floor from 70 | evasive | 0.680 | 0.212 | 0.202 | 0.636 | 0.731 | 0.000 | 0.000 |
| logistic_regression + rules floor from 0 | evasive | 0.661 | 0.135 | 0.140 | 0.304 | 0.319 | 0.001 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 50 | evasive | 0.651 | 0.182 | 0.129 | 0.650 | 0.740 | 0.000 | 0.000 |
| histgb_monotonic_legacy10 + rules floor from 0 | evasive | 0.595 | 0.119 | 0.129 | 0.285 | 0.298 | 0.000 | 0.000 |

## Winner calibration on test (isotonic, fitted on validation)
Brier raw 0.00356 -> calibrated 0.00358

| bin | rows | mean_predicted | observed_attack_rate |
|---|---|---|---|
| 0.00-0.01 | 285302 | 0.000 | 0.000 |
| 0.01-0.05 | 10644 | 0.019 | 0.019 |
| 0.05-0.10 | 2292 | 0.074 | 0.083 |
| 0.10-0.20 | 669 | 0.160 | 0.143 |
| 0.20-0.40 | 1631 | 0.241 | 0.237 |
| 0.40-0.60 | 174 | 0.555 | 0.448 |
| 0.60-0.80 | 531 | 0.625 | 0.637 |
| 0.80-1.00 | 3327 | 0.968 | 0.964 |

## Hand-written scenarios (risk x 100)
| preset | expected | rules_v1 | logistic_regression | random_forest | histgb | histgb_monotonic | lightgbm | lightgbm_monotonic | xgboost | xgboost_monotonic | histgb_monotonic_legacy10 | isolation_forest |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Chai stall | legit | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 13 |
| Genuine bill payment link | legit | 25 | 3 | 18 | 4 | 15 | 5 | 12 | 4 | 14 | 11 | 41 |
| Rent to known landlord | legit | 25 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 29 |
| Deposit to new genuine payee | legit | 40 | 3 | 1 | 0 | 2 | 0 | 2 | 0 | 2 | 15 | 42 |
| Traveller paying a hotel | legit | 55 | 1 | 2 | 0 | 2 | 0 | 2 | 0 | 2 | 16 | 50 |
| New phone, normal payment | legit | 30 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 27 |
| SIM-swap fraud | attack | 100 | 100 | 89 | 94 | 100 | 97 | 100 | 100 | 100 | 95 | 87 |
| Screen-share scam | attack | 70 | 97 | 62 | 11 | 99 | 7 | 99 | 38 | 99 | 92 | 59 |
| Stolen phone | attack | 65 | 99 | 88 | 92 | 100 | 94 | 100 | 100 | 100 | 94 | 72 |
| Stolen phone, careful thief | attack | 45 | 77 | 71 | 30 | 75 | 48 | 85 | 45 | 84 | 16 | 55 |
| Fake merchant collect request | attack | 60 | 98 | 97 | 98 | 100 | 98 | 100 | 98 | 100 | 95 | 65 |
| QR 'scan to receive' scam | attack | 25 | 28 | 85 | 87 | 74 | 86 | 77 | 92 | 78 | 15 | 47 |
| Fake customer care | attack | 55 | 88 | 93 | 95 | 99 | 94 | 99 | 96 | 99 | 86 | 54 |
| Phishing link (fake KYC SMS) | attack | 25 | 52 | 95 | 95 | 95 | 96 | 96 | 97 | 94 | 15 | 50 |
