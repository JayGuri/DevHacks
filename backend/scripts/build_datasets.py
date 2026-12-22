"""Rebuild the two bundled datasets from their public sources.

The results are committed (about 3 MB), so you only need this to change the subset.

    curl -L -o femnist.parquet https://huggingface.co/datasets/flwrlabs/femnist/resolve/main/data/train-00000-of-00001.parquet
    curl -L -o shakespeare.txt https://raw.githubusercontent.com/karpathy/char-rnn/master/data/tinyshakespeare/input.txt
    pip install pyarrow pillow
    python scripts/build_datasets.py femnist.parquet shakespeare.txt

FEMNIST (LEAF, from NIST SD19) records who wrote each character. That gives a natural
federated split: one writer is one person's device, and nobody writes a 7 the same way.
"""

import collections
import io
import sys
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / "arfl" / "data"
TRAIN_WRITERS, TEST_WRITERS = 120, 25
SPEAKERS, CHARS_PER_SPEAKER = 40, 12_000


def centre(ink: np.ndarray) -> np.ndarray:
    """MNIST's normalisation: fit the ink in a 20x20 box, then centre its mass in 28x28.

    The drawing pad does the same to what people draw (frontend/src/node/digits.ts).
    """
    ys, xs = np.nonzero(ink > 40)
    if not len(ys):
        return ink
    crop = Image.fromarray(ink[ys.min() : ys.max() + 1, xs.min() : xs.max() + 1])
    scale = 20 / max(crop.size)
    size = [max(1, round(s * scale)) for s in crop.size]
    small = np.array(crop.resize(size, Image.Resampling.BILINEAR), np.float32)
    small *= 255 / max(small.max(), 1)
    total = small.sum()
    cy = (small.sum(axis=1) * np.arange(small.shape[0])).sum() / total
    cx = (small.sum(axis=0) * np.arange(small.shape[1])).sum() / total
    top = int(np.clip(round(13.5 - cy), 0, 28 - small.shape[0]))
    left = int(np.clip(round(13.5 - cx), 0, 28 - small.shape[1]))
    out = np.zeros((28, 28), np.float32)
    out[top : top + small.shape[0], left : left + small.shape[1]] = small
    return out.round().astype(np.uint8)


def digits(path: str) -> None:
    f = pq.ParquetFile(path)
    meta = f.read(columns=["writer_id", "character"])
    writer = np.array(meta["writer_id"].to_pylist())
    label = meta["character"].to_numpy()
    is_digit = label < 10
    names, counts = np.unique(writer[is_digit], return_counts=True)
    eligible = names[counts >= 100]
    picked = np.random.default_rng(7).permutation(eligible)[: TRAIN_WRITERS + TEST_WRITERS]
    index = {w: i for i, w in enumerate(picked)}

    xs, ys, ws = [], [], []
    offset = 0
    for g in range(f.num_row_groups):
        n = f.metadata.row_group(g).num_rows
        rows = np.flatnonzero(is_digit[offset : offset + n] & np.isin(writer[offset : offset + n], picked))
        if len(rows):
            images = f.read_row_group(g, columns=["image"])["image"].take(rows).to_pylist()
            for r, image in zip(rows, images, strict=True):
                pixels = np.array(Image.open(io.BytesIO(image["bytes"])).convert("L"))
                ink = 255 - pixels if pixels[0, 0] > 127 else pixels  # ink = 255, paper = 0
                xs.append(centre(ink))
                ys.append(label[offset + r])
                ws.append(index[writer[offset + r]])
        offset += n
    x, y, w = np.stack(xs).astype(np.uint8), np.array(ys, np.uint8), np.array(ws, np.int16)
    train = w < TRAIN_WRITERS
    np.savez_compressed(
        OUT / "femnist_digits.npz",
        x_train=x[train],
        y_train=y[train],
        client_train=w[train],
        x_test=x[~train],
        y_test=y[~train],
    )
    print(f"digits: {train.sum()} train from {TRAIN_WRITERS} writers, {(~train).sum()} test from {TEST_WRITERS} others")


def shakespeare(path: str) -> None:
    lines = collections.defaultdict(list)
    for block in Path(path).read_text("utf-8").split("\n\n"):
        speaker, _, speech = block.partition("\n")
        if speaker.endswith(":") and speech:
            lines[speaker[:-1]].append(speech)
    ranked = sorted(lines, key=lambda s: -sum(map(len, lines[s])))[:SPEAKERS]
    text = {s: "\n".join(lines[s])[:CHARS_PER_SPEAKER] for s in ranked}
    np.savez_compressed(OUT / "shakespeare.npz", speakers=np.array(ranked), text=np.array([text[s] for s in ranked]))
    print(f"shakespeare: {sum(map(len, text.values()))} characters from {len(ranked)} speakers")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    digits(sys.argv[1])
    shakespeare(sys.argv[2])
