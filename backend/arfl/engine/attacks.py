"""What a Byzantine client sends instead of its honest update."""

from collections.abc import Callable

import numpy as np

from .model import Array

ATTACKS: dict[str, str] = {
    "none": "No attack",
    "sign_flipping": "Pushes the model in the opposite direction",
    "gradient_scaling": "Sends its update 20 times too large",
    "gaussian_noise": "Buries its update in noise",
    "random_noise": "Sends pure noise with a plausible size",
    "zero_gradient": "Sends nothing useful, and free-rides on everyone else",
    "label_flipping": "Trains honestly on deliberately wrong labels",
    "a_little_is_enough": "Colluders shift each weight just inside the honest spread",
}


def poison(attack: str, honest: Array, peers: Callable[[], Array], rng: np.random.Generator) -> Array:
    """Turn an honest delta into a malicious one.

    `peers` returns recent honest updates (rows), for attackers that can see the network.
    `label_flipping` is absent: it poisons the data before training (see `flip_labels`).
    """
    if attack in ("none", "label_flipping"):
        return honest
    rms = float(np.sqrt(np.mean(honest**2))) + 1e-12
    if attack == "sign_flipping":
        return -4 * honest
    if attack == "gradient_scaling":
        return 20 * honest
    if attack == "gaussian_noise":
        return honest + rng.normal(0, 5 * rms, honest.shape).astype(np.float32)
    if attack == "random_noise":
        return rng.normal(0, rms, honest.shape).astype(np.float32)
    if attack == "zero_gradient":
        return np.zeros_like(honest)
    if attack == "a_little_is_enough":  # Baruch et al., NeurIPS 2019
        rows = peers()
        if len(rows) < 2:
            return -honest
        return (rows.mean(axis=0) - 1.0 * rows.std(axis=0)).astype(np.float32)
    raise ValueError(f"unknown attack {attack!r}")


def flip_labels(y: Array, classes: int) -> Array:
    return (classes - 1 - y.astype(np.int64)).astype(y.dtype)
