# Benchmarks

Everything here is computed by the same engine the product runs. From `backend/`:

| Command | Tables | Time on a laptop |
|---|---|---|
| `python benchmarks/run.py 3` | Digits | 17 minutes |
| `python benchmarks/run.py 2 shakespeare` | Shakespeare | 10 minutes |
| `python benchmarks/privacy.py` | What privacy costs | 20 seconds |

The last two sections came from one-off experiments with no script in this repository, and say so.

**SABD** is Staleness-Aware Byzantine Detection, the part that decides which updates to refuse. The
**undefended** model is a copy trained on the same updates with no protection at all.

**Setup:** FEMNIST digits, 16 devices (4 attacking, 4 slow), 40 rounds of 8 accepted updates, label skew 0.5,
2 local passes. Accuracy is the mean of the last three rounds on 2,961 digits from 25 writers no device
holds. Guessing scores 10%. Three seeds is enough to see large effects, not differences of a point or two.

## Results

Test accuracy, SABD off (mean of 3 seeds)

| Attack | Plain average | Trimmed mean | Median | Multi-Krum | Reputation |
|---|---:|---:|---:|---:|---:|
| None | 90.6% | 90.3% | 90.2% | 90.2% | 90.5% |
| Flipped direction | 26.8% | 72.4% | 78.9% | 85.2% | 63.0% |
| Oversized | 75.9% | 82.6% | 89.8% | 81.6% | 66.1% |
| Added noise | 90.1% | 89.9% | 89.8% | 89.7% | 90.2% |
| Pure noise | 89.2% | 88.7% | 88.4% | 89.2% | 89.9% |
| Silence | 89.0% | 88.2% | 87.5% | 87.9% | 89.4% |
| Wrong labels | 83.2% | 86.0% | 86.9% | 88.4% | 89.2% |
| A little is enough | 89.6% | 88.8% | 88.7% | 89.1% | 89.4% |

Test accuracy, SABD on (mean of 3 seeds)

| Attack | Plain average | Trimmed mean | Median | Multi-Krum | Reputation |
|---|---:|---:|---:|---:|---:|
| None | 90.4% | 90.2% | 90.1% | 90.1% | 90.5% |
| Flipped direction | 89.1% | 89.4% | 89.4% | 89.3% | 88.2% |
| Oversized | 89.6% | 89.6% | 89.4% | 89.3% | 89.7% |
| Added noise | 89.5% | 89.9% | 88.9% | 89.4% | 90.0% |
| Pure noise | 89.8% | 89.9% | 89.3% | 88.6% | 87.9% |
| Silence | 89.6% | 89.8% | 89.3% | 89.4% | 89.6% |
| Wrong labels | 89.3% | 89.6% | 89.1% | 89.0% | 89.1% |
| A little is enough | 89.7% | 89.2% | 88.3% | 88.9% | 89.3% |

Detection (SABD on, trimmed mean) and the undefended twin

| Attack | Attack updates caught | Honest updates refused | Undefended accuracy |
|---|---:|---:|---:|
| None | n/a | 3.0% | 89.2% |
| Flipped direction | 97.0% | 4.8% | 10.3% |
| Oversized | 99.1% | 4.9% | 9.7% |
| Added noise | 98.2% | 4.7% | 87.5% |
| Pure noise | 96.3% | 4.6% | 90.1% |
| Silence | 100.0% | 5.0% | 90.0% |
| Wrong labels | 91.9% | 3.9% | 73.2% |
| A little is enough | 0.0% | 6.0% | 90.0% |

"SABD off" columns still cap each update at twice the median length. The undefended model has no cap at all,
which is why it falls further than the plain average does.

## What this shows

- **Direction flipping and scaling destroy an undefended model** (about 10%). With detection on, every
  averaging rule stays within about three points of the attack-free result.
- **Detection does the heavy lifting against flipping.** Without it, robust averaging alone reaches 63% to 85%.
- **Wrong labels** cost an undefended model about 16 points, and almost nothing with detection on.
- **Noise and silence do little harm here**, defended or not. Detection refuses them, but accuracy would have
  been fine. High "caught" figures for these attacks are not evidence of accuracy saved.
- **"A little is enough" is never caught.** It also did no measurable harm in this setup. Against a different
  model or a larger share of attackers it could.
- **The cost:** 3% to 6% of honest updates are refused.

## Shakespeare

Next-letter prediction, 1,200 characters per device, 1 local pass, trimmed mean, two seeds. Always guessing a
space scores 16%.

| Attack | Undefended | Averaging only | With SABD | Attacks caught | Honest refused |
|---|---:|---:|---:|---:|---:|
| None | 25.1% | 33.7% | 33.6% | n/a | 0.0% |
| Flipped direction | 9.5% | 28.1% | 32.6% | 95.1% | 1.3% |
| Oversized | 6.1% | 33.7% | 32.1% | 98.6% | 2.4% |
| Added noise | 29.2% | 33.3% | 32.7% | 98.6% | 5.2% |
| Pure noise | 33.0% | 32.2% | 32.5% | 94.5% | 0.0% |
| Silence | 32.6% | 31.7% | 32.7% | 100.0% | 2.4% |
| Wrong labels | 27.0% | 31.8% | 32.7% | 94.5% | 0.9% |
| A little is enough | 31.5% | 32.4% | 32.6% | 0.0% | 0.0% |

The amount of data matters. With 300 characters per device, accuracy stayed near 23% and about a third of honest
updates were refused, because updates from so little text barely agree with one another.

## What privacy costs

Digits, 24 honest devices, plain average over 12 updates, clip 0.5, 40 rounds, mean of five seeds. The privacy noise is
never the same twice, so repeats differ by a few points:

| Noise | Epsilon | Accuracy |
|---:|---:|---:|
| None | none | 91% |
| 0.3 | 275 | 86% |
| 0.5 | 119 | 75% |
| 1.0 | 42 | 45% |

Below 10 is generally considered a useful guarantee. Two dozen devices cannot get there and still learn much.

## The change to SABD

The original detector added a share of the model's drift to every late update before comparing it. That gives
late attackers the honest direction for free. This version compares a late update with where the model went
after that device downloaded it. Separation of late attackers from late honest devices, as area under the ROC
curve (0.5 is a coin flip):

| Attack | Original | Now |
|---|---:|---:|
| Pure noise | 0.465 | 0.921 |
| Wrong labels | 0.767 | 0.963 |
| Flipped direction | 0.950 | 0.988 |
| Added noise | 0.775 | 0.883 |
| A little is enough | 0.204 | 0.714 |

This comparison came from a one-off experiment on the uncentred version of the digits, before the final
defaults were chosen. Treat it as the reason for the design, not as a product figure.

## People taking part from a browser

One person holding a few digits from a single writer, sending an update every round; three seeds. A one-off
experiment with no script here, so read it as a guide to behaviour.

| Examples | Joined at | Honest, updates 2 to 6 accepted | Flipped | Wrong labels |
|---|---|---:|---:|---:|
| 4 | round 3 | 15 of 15 | 0 of 15 | 0 of 15 |
| 10 | round 3 | 15 of 15 | 0 of 15 | 0 of 15 |
| 4 | round 20 | 5 of 15 | 0 of 15 | 0 of 15 |
| 10 | round 20 | 9 of 15 | not measured | not measured |

First updates are never judged on direction, so most bad ones get in once. Late in training a few examples carry
almost no signal and honest people are often refused. The interface says so when it happens.
