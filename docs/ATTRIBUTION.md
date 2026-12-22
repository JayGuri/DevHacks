# Component Attribution

This project builds upon the following research contributions and open-source components.

---

## LEAF Benchmark Datasets (FEMNIST, Shakespeare)

**Citation:** Caldas, S., Duddu, S.M.K., Wu, P., Li, T., Konečný, J., McMahan, H.B., Smith, V., and Talwalkar, A.  
**Title:** "LEAF: A Benchmark for Federated Settings"  
**Reference:** arXiv:1812.01097, 2018  
**URL:** https://arxiv.org/abs/1812.01097  
**Usage:** Two tasks: the digit classes of FEMNIST, split by writer, and Shakespeare next-character prediction, split by speaker. FEMNIST was downloaded from the `flwrlabs/femnist` copy on Hugging Face. `backend/scripts/build_datasets.py` shows every processing step.

---

## three.js and fonts

**three.js** (MIT) draws the 3D scene. https://threejs.org  
**Bricolage Grotesque** and **Barlow** (SIL Open Font License 1.1) are served from the site through Fontsource.

---

## FedProx Algorithm

**Citation:** Li, T., Sahu, A.K., Zaheer, M., Sanjabi, M., Talwalkar, A., and Smith, V.  
**Title:** "Federated Optimization in Heterogeneous Networks"  
**Reference:** MLSys 2020  
**URL:** https://arxiv.org/abs/1812.06127  
**Usage:** The proximal term keeps local training close to the starting model, in `backend/arfl/engine/model.py` and `frontend/src/node/mlp.ts`.

---

## Multi-Krum

**Citation:** Blanchard, P., El Mhamdi, E.M., Guerraoui, R., and Stainer, J.  
**Title:** "Machine Learning with Adversaries: Byzantine Tolerant Gradient Descent"  
**Reference:** NeurIPS 2017  
**URL:** https://proceedings.neurips.cc/paper/2017/hash/f4b9ec30ad9f68f89b29639786cb62ef-Abstract.html  
**Usage:** One of the five averaging rules, in `backend/arfl/engine/aggregate.py`.

---

## FedBuff — Buffered Asynchronous Aggregation

**Citation:** Nguyen, J., Malik, K., Zhan, H., Yousefpour, A., Rabbat, M., Malek, M., and Huba, D.  
**Title:** "Federated Learning with Buffered Asynchronous Aggregation"  
**Reference:** AISTATS 2022  
**URL:** https://arxiv.org/abs/2106.06639  
**Usage:** Buffered asynchronous averaging with lateness discounting, in `backend/arfl/engine/simulation.py`.

---

## Coordinate-wise Trimmed Mean

**Citation:** Yin, D., Chen, Y., Kannan, R., and Bartlett, P.  
**Title:** "Byzantine-Robust Distributed Learning: Towards Optimal Statistical Rates"  
**Reference:** ICML 2018  
**URL:** https://arxiv.org/abs/1803.10032  
**Usage:** The default averaging rule. The coordinate-wise median comes from the same paper. Both are in `backend/arfl/engine/aggregate.py`.

---

## Differential Privacy 

**Citation:** Abadi, M., Chu, A., Goodfellow, I., McMahan, H.B., Mironov, I., Talwar, K., and Zhang, L.  
**Title:** "Deep Learning with Differential Privacy"  
**Reference:** CCS 2016  
**URL:** https://arxiv.org/abs/1607.00133  
**Usage:** Clipping and Gaussian noise, in `backend/arfl/engine/privacy.py`, applied per device rather than per example.

---

## Gaussian Differential Privacy (accounting)

**Citation:** Dong, J., Roth, A., and Su, W.J.  
**Title:** "Gaussian Differential Privacy"  
**Reference:** Journal of the Royal Statistical Society Series B, 2022  
**URL:** https://arxiv.org/abs/1905.02383  
**Usage:** Exact composition of Gaussian releases and conversion to epsilon, in `backend/arfl/engine/privacy.py`.

---

## "A Little Is Enough" attack

**Citation:** Baruch, G., Baruch, M., and Goldberg, Y.  
**Title:** "A Little Is Enough: Circumventing Defenses For Distributed Learning"  
**Reference:** NeurIPS 2019  
**URL:** https://arxiv.org/abs/1902.06156  
**Usage:** The stealth attack, in `backend/arfl/engine/attacks.py`.
