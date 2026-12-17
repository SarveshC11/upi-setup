import pytest

pytest.importorskip("sklearn")


def test_quick_comparison_runs_and_layers_only_add_protection(tmp_path):
    import pandas as pd

    from eval.policy_comparison import POLICIES, run

    res = run(tmp_path, quick=True)
    stopped = res["money_stopped"]
    assert set(stopped) == set(POLICIES)
    # each added layer can only stop more money than the process it builds on
    assert stopped["guard"] >= stopped["today"]
    assert stopped["guard_follow"] >= stopped["guard"]
    assert stopped["guard_follow_watch"] >= stopped["guard_follow"]
    assert stopped["guard_follow_today"] >= stopped["guard_follow"]
    assert stopped["full_system"] >= stopped["sender_model"]
    assert stopped["full_system"] >= stopped["guard_follow_today"]
    assert (tmp_path / "report.md").exists()
    sens = pd.read_csv(tmp_path / "sensitivity.csv")
    assert len(sens) == 2 * 3 * 3 * 2
