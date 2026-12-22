import json
from pathlib import Path

import numpy as np
import pytest

from arfl.engine.aggregate import AGGREGATORS, aggregate, trim_count
from arfl.engine.attacks import ATTACKS, poison
from arfl.engine.model import Mlp, local_update
from arfl.engine.privacy import epsilon, sensitivity
from arfl.engine.sabd import Detector
from arfl.engine.simulation import Config, Simulation
from arfl.engine.tasks import load_task, partition, text_examples

FIXTURE = Path(__file__).parent / "fixtures" / "parity.json"


def rounds(sim):
    return [e for e in sim.events() if e["type"] == "round"]


def test_gradient_matches_finite_differences():
    model, rng = Mlp(6, 5, 3), np.random.default_rng(0)
    params = model.init(rng).astype(np.float64)
    x, y = rng.normal(size=(8, 6)), rng.integers(0, 3, 8)
    _, grad = model.loss_and_grad(params, x, y)
    for i in rng.choice(model.size, 25, replace=False):
        bump = np.zeros_like(params)
        bump[i] = 1e-6
        slope = (model.loss_and_grad(params + bump, x, y)[0] - model.loss_and_grad(params - bump, x, y)[0]) / 2e-6
        assert slope == pytest.approx(grad[i], abs=1e-6)


def parity_case() -> dict:
    model, rng = Mlp(4, 3, 3), np.random.default_rng(5)
    start = model.init(rng)
    x, y = rng.normal(size=(6, 4)).astype(np.float32), rng.integers(0, 3, 6)
    params = start.copy()
    for _ in range(3):  # full-batch steps, so shuffling order cannot matter
        _, grad = model.loss_and_grad(params, x, y)
        params -= 0.1 * (grad + 0.01 * (params - start))
    return {
        "shape": [4, 3, 3],
        "start": start.tolist(),
        "x": x.ravel().tolist(),
        "y": y.tolist(),
        "delta": (params - start).tolist(),
        "probabilities": model.probabilities(params, x).ravel().tolist(),
    }


def test_browser_parity_fixture_is_current():
    """The frontend tests check the TypeScript trainer against this same file."""
    case = parity_case()
    if not FIXTURE.exists():
        FIXTURE.write_text(json.dumps(case))
    stored = json.loads(FIXTURE.read_text())
    np.testing.assert_allclose(stored["delta"], case["delta"], atol=1e-6)


def test_clients_never_share_a_writer():
    task, rng = load_task("digits"), np.random.default_rng(1)
    owners = [set(task.owner[s]) for s in partition(task, 10, 0.5, 200, rng)]
    assert len(set.union(*owners)) == sum(map(len, owners))


def test_text_examples_predict_the_next_character():
    x, y = text_examples("abcdefghijklm")
    assert x.shape == (3, 10) and y[0] == x[1][-1]
    assert len(text_examples("short")[0]) == 0


@pytest.mark.parametrize("method", [m for m in AGGREGATORS if m not in ("fedavg", "reputation")])
def test_robust_rules_ignore_a_minority_of_outliers(method):
    rng = np.random.default_rng(0)
    honest = rng.normal(1, 0.1, (7, 200)).astype(np.float32)
    rows = np.vstack([honest, np.full((2, 200), 1000, np.float32)])
    result = aggregate(method, rows, np.ones(9, np.float32), 0.25)
    assert np.abs(result - 1).max() < 0.5
    assert aggregate("fedavg", rows, np.ones(9), 0.25).mean() > 100


@pytest.mark.parametrize("n", range(1, 13))
def test_trimming_always_leaves_something(n):
    assert n - 2 * trim_count(n, 0.45) >= 1


def test_reputation_with_no_trust_does_not_move_the_model():
    assert not aggregate("reputation", np.ones((3, 4), np.float32), np.zeros(3), 0.2).any()


@pytest.mark.parametrize("attack", [a for a in ATTACKS if a not in ("none", "label_flipping")])
def test_attacks_change_the_update_but_not_the_input(attack):
    rng = np.random.default_rng(0)
    honest = rng.normal(size=100).astype(np.float32)
    before = honest.copy()
    assert not np.array_equal(poison(attack, honest, lambda: rng.normal(size=(5, 100)), rng), honest)
    np.testing.assert_array_equal(honest, before)


def test_epsilon_matches_the_exact_gaussian_mechanism():
    # Balle & Wang (2018): at sensitivity 1 and sigma 1, epsilon is about 4.38 for delta 1e-5.
    assert epsilon(1, 1.0) == pytest.approx(4.38, abs=0.02)
    assert epsilon(4, 2.0) == pytest.approx(epsilon(1, 1.0))
    assert epsilon(0, 1.0) == 0
    assert epsilon(10, 0.1) > 500  # the old default setting offered no real protection


def test_trimmed_mean_sensitivity_bound_holds():
    rng = np.random.default_rng(3)
    for _ in range(200):
        rows = rng.normal(size=(8, 30)).astype(np.float32)
        rows /= np.maximum(1, np.linalg.norm(rows, axis=1))[:, None]
        other = rows.copy()
        other[0] = -rows[0]
        a, b = (aggregate("trimmed_mean", r, np.ones(8), 0.25) for r in (rows, other))
        assert np.linalg.norm(a - b) <= sensitivity("trimmed_mean", 8, 1, 0.25) + 1e-5


def test_stale_honest_node_is_kept_and_stale_attacker_is_caught():
    rng = np.random.default_rng(0)
    path = rng.normal(size=2000).astype(np.float32)
    detector = Detector()

    def noisy(sign):
        return (sign * path + rng.normal(size=2000)).astype(np.float32)

    for _ in range(4):
        for name in ("a", "b", "c", "d"):
            honest = detector.inspect(name, noisy(1), path)
        liar = detector.inspect("liar", noisy(-1), path)
    assert honest.accepted
    assert liar.reason == "direction"
    assert detector.trust("a") > 0.8 and detector.trust("liar") == 0


def test_detector_refuses_nan_and_oversized_updates():
    detector = Detector()
    for i in range(6):
        detector.inspect(f"n{i}", np.ones(10, np.float32), None)
    assert detector.inspect("x", np.full(10, np.nan, np.float32), None).reason == "invalid"
    assert detector.inspect("y", np.full(10, 50, np.float32), None).reason == "size"
    assert detector.inspect("z", np.zeros(10, np.float32), None).reason == "silent"


def test_same_seed_gives_the_same_run():
    config = {"clients": 6, "rounds": 3, "buffer_size": 3, "local_epochs": 1}
    assert list(Simulation(Config(**config)).events()) == list(Simulation(Config(**config)).events())


def test_defence_beats_the_undefended_twin():
    sim = Simulation(Config(rounds=22))
    last = rounds(sim)[-1]
    assert last["accuracy"] > 0.7
    assert last["accuracy"] > last["twinAccuracy"] + 0.3
    assert last["tp"] / (last["tp"] + last["fn"]) > 0.7


def test_shakespeare_learns():
    last = rounds(Simulation(Config(task="shakespeare", attack="none", rounds=20, local_epochs=1)))[-1]
    assert last["accuracy"] > 0.2  # chance is 1.5%


def test_staleness_emerges_from_slow_clients():
    sim = Simulation(Config(attack="none", rounds=10, local_epochs=1))
    seen = {"slow": [], "honest": []}
    for e in sim.events():
        if e["type"] == "update":
            seen[sim.nodes[e["node"]].kind].append(e["staleness"])
    assert np.mean(seen["slow"]) > np.mean(seen["honest"]) + 1


def test_privacy_budget_is_never_overspent():
    config = Config(attack="none", privacy=True, noise_multiplier=2, epsilon_budget=6, rounds=60, local_epochs=1)
    sim = Simulation(config)
    spent = [e["epsilon"] for e in rounds(sim)]
    assert 0 < spent[-1] <= 6 and len(spent) < 60


def test_blocked_nodes_stop_contributing():
    sim = Simulation(Config(clients=6, rounds=4, buffer_size=3, local_epochs=1, attack="none"))
    sim.set_blocked("n01", True)
    events = list(sim.events())
    assert all("n01" not in e["contributors"] for e in events if e["type"] == "round")
    assert {e["reason"] for e in events if e["type"] == "update" and e["node"] == "n01"} == {"blocked"}


def test_local_update_does_not_touch_its_inputs():
    model, rng = Mlp(4, 3, 2), np.random.default_rng(0)
    start = model.init(rng)
    before = start.copy()
    x, y = rng.normal(size=(8, 4)), rng.integers(0, 2, 8)
    local_update(model, start, x, y, epochs=1, lr=0.1, batch=4, prox=0, rng=rng)
    np.testing.assert_array_equal(start, before)


def test_private_runs_do_not_leak_around_the_noise():
    config = {"clients": 6, "rounds": 3, "buffer_size": 3, "local_epochs": 1, "privacy": True}
    first, second = Simulation(Config(**config)), Simulation(Config(**config))
    events = list(first.events())
    list(second.events())
    assert not np.array_equal(first.params, second.params)  # the public seed does not give the noise away
    assert all(e["twinAccuracy"] is None for e in events if e["type"] == "round")
    assert all(e["norm"] == e["alignment"] == 0 for e in events if e["type"] == "update")


def test_live_updates_cannot_push_past_the_privacy_budget():
    sim = Simulation(Config(clients=6, buffer_size=3, privacy=True, noise_multiplier=2, epsilon_budget=5, rounds=50))
    for _ in range(90):
        sim.submit("live-x", 0, np.zeros(sim.model.size, np.float32), 5, "x")
    assert max(e["epsilon"] for e in rounds(sim)) <= 5
    assert sim.exhausted
