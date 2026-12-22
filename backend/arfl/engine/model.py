"""A one-hidden-layer network over a flat parameter vector.

The browser node (frontend/src/node/mlp.ts) implements the same layout and maths, and
tests/fixtures/parity.json holds both to the same numbers. Change them together.

Layout: W1 (inputs x hidden), b1 (hidden), W2 (hidden x classes), b2 (classes), row-major.
"""

from dataclasses import dataclass

import numpy as np

Array = np.ndarray


@dataclass(frozen=True)
class Mlp:
    inputs: int
    hidden: int
    classes: int

    @property
    def size(self) -> int:
        return (self.inputs + 1) * self.hidden + (self.hidden + 1) * self.classes

    def init(self, rng: np.random.Generator) -> Array:
        w1 = rng.normal(0, np.sqrt(2 / self.inputs), (self.inputs, self.hidden))
        w2 = rng.normal(0, np.sqrt(1 / self.hidden), (self.hidden, self.classes))
        parts = [w1.ravel(), np.zeros(self.hidden), w2.ravel(), np.zeros(self.classes)]
        return np.concatenate(parts).astype(np.float32)

    def split(self, params: Array) -> tuple[Array, Array, Array, Array]:
        a = self.inputs * self.hidden
        b = a + self.hidden
        c = b + self.hidden * self.classes
        return (
            params[:a].reshape(self.inputs, self.hidden),
            params[a:b],
            params[b:c].reshape(self.hidden, self.classes),
            params[c:],
        )

    def probabilities(self, params: Array, x: Array) -> Array:
        w1, b1, w2, b2 = self.split(params)
        logits = np.maximum(x @ w1 + b1, 0) @ w2 + b2
        logits -= logits.max(axis=1, keepdims=True)
        e = np.exp(logits)
        return e / e.sum(axis=1, keepdims=True)

    def loss_and_grad(self, params: Array, x: Array, y: Array) -> tuple[float, Array]:
        w1, b1, w2, b2 = self.split(params)
        h = np.maximum(x @ w1 + b1, 0)
        logits = h @ w2 + b2
        logits -= logits.max(axis=1, keepdims=True)
        e = np.exp(logits)
        p = e / e.sum(axis=1, keepdims=True)
        n = len(y)
        rows = np.arange(n)
        loss = float(-np.log(p[rows, y] + 1e-12).mean())
        p[rows, y] -= 1
        p /= n
        grad = np.empty_like(params)
        g1, gb1, g2, gb2 = self.split(grad)
        np.matmul(h.T, p, out=g2)
        p.sum(axis=0, out=gb2)
        back = (p @ w2.T) * (h > 0)
        np.matmul(x.T, back, out=g1)
        back.sum(axis=0, out=gb1)
        return loss, grad

    def evaluate(self, params: Array, x: Array, y: Array) -> tuple[float, float]:
        """Return (accuracy, loss). A model blown up by an attack scores as chance, not NaN."""
        with np.errstate(all="ignore"):
            p = self.probabilities(params, x)
            if not np.isfinite(p).all():
                return 1 / self.classes, float(np.log(self.classes) * 4)
            loss = -np.log(p[np.arange(len(y)), y] + 1e-12).mean()
        return float((p.argmax(axis=1) == y).mean()), float(loss)


def local_update(
    model: Mlp,
    start: Array,
    x: Array,
    y: Array,
    *,
    epochs: int,
    lr: float,
    batch: int,
    prox: float,
    rng: np.random.Generator,
) -> tuple[Array, float]:
    """FedProx local training. Return (delta from `start`, mean training loss)."""
    params = start.copy()
    losses = []
    with np.errstate(all="ignore"):  # a poisoned starting model may overflow; callers check
        for _ in range(epochs):
            order = rng.permutation(len(y))
            for i in range(0, len(y), batch):
                pick = order[i : i + batch]
                loss, grad = model.loss_and_grad(params, x[pick], y[pick])
                if prox:
                    grad += prox * (params - start)
                params -= lr * grad
                losses.append(loss)
        return params - start, float(np.mean(losses))
