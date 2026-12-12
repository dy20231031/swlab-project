"""학습자 분리, 추천 순위 비교와 경과 시간별 오차 계산."""
import numpy as np
import pandas as pd
from sklearn.model_selection import KFold

from recall_models import DAY, INPUTS, fit_models, predict

SEED = 370
FOLDS = 5
RATIOS = (10, 20, 30)
MIN_GROUP = 10
TRIALS = 10_000
RANDOM_BATCH_SIZE = 200
METHODS = ("time", "history", "logit", "curve")
PROBABILITIES = ("history", "logit", "curve")
NAMES = {"time": "경과 시간순", "history": "과거 오답률", "logit": "로지스틱 회귀",
         "curve": "망각곡선", "random": "무작위 평균"}


def learner_folds(data, folds, seed):
    """훈련과 결과 재현에서 같은 학습자 분할을 사용한다."""
    # 기록을 나누면 한 학습자가 양쪽에 섞일 수 있으므로 고유한 학습자 ID를 나눈다.
    users = np.sort(data["learner"].unique())
    splitter = KFold(n_splits=folds, shuffle=True, random_state=seed)
    for fold, (train_idx, test_idx) in enumerate(splitter.split(users), start=1):
        yield fold, users[train_idx], users[test_idx]


def selection_size(candidate_count, percent):
    """묶음마다 추천 개수의 소수점 아래를 버린다. 개별 값과 열 모두 지원한다."""
    return candidate_count * percent // 100


def cross_validate(data):
    predictions, audits, models = [], [], {}
    for fold, train_users, test_users in learner_folds(data, FOLDS, SEED):
        train = data[data["learner"].isin(train_users)]
        test = data[data["learner"].isin(test_users)]
        overlap = len(set(train["learner"]) & set(test["learner"]))
        if overlap or train["miss"].nunique() != 2:
            raise ValueError("학습자 중복 또는 학습용 정오답 분포를 확인하세요.")
        print(f"  {fold}/{FOLDS}회차   학습 {len(train_users):,}명 / 평가 {len(test_users):,}명", flush=True)
        model = fit_models(train[INPUTS], train["miss"].to_numpy(dtype=int))
        scores = predict(test[INPUTS], model)
        if not all(np.isfinite(v).all() for v in scores.values()):
            raise ValueError("모델 예측에 유효하지 않은 값이 있습니다.")
        part = test[["learner", "at", "gap_s", "miss"]].assign(fold=fold, **scores)
        predictions.append(part)
        audits.append({"fold": fold, "train_users": len(train_users), "test_users": len(test_users),
                       "overlap": overlap, "train_rows": len(train), "test_rows": len(test)})
        models[str(fold)] = model
    out = pd.concat(predictions)
    if not out.index.sort_values().equals(data.index) or out.index.has_duplicates:
        raise ValueError("평가에서 빠지거나 두 번 포함된 기록이 있습니다.")
    return out, pd.DataFrame(audits), models


def random_baseline(n, errors, k):
    """각 묶음에서 중복 없이 k개를 고를 때 포함될 오답 수를 초기하분포로 뽑는다."""
    rng = np.random.default_rng(SEED)
    counts = []
    # 모든 단어를 1만 번씩 복사하는 대신, 200회씩 나누어 오답 수만 집계한다.
    for start in range(0, TRIALS, RANDOM_BATCH_SIZE):
        size = (min(RANDOM_BATCH_SIZE, TRIALS - start), len(n))
        sampled = rng.hypergeometric(errors, n - errors, k, size=size)
        counts.extend(sampled.sum(axis=1))
    return float(np.mean(counts)), float(np.sum(k * errors / n))


def ranking(predictions):
    """실제 관측된 동일 후보 안에서 방법마다 같은 수를 고른다."""
    records = []
    users = set()
    for (user, _), group in predictions.groupby(["learner", "at"], sort=False):
        n = len(group)
        if n < MIN_GROUP:
            continue
        users.add(user)
        y = group["miss"].to_numpy(dtype=int)
        # 예측값이 같은 경우 입력 순서를 유지한다.
        order = {m: np.argsort(-group[m].to_numpy(), kind="stable") for m in METHODS}
        for pct in RATIOS:
            k = selection_size(n, pct)
            hits = {m: int(y[order[m][:k]].sum()) for m in METHODS}
            records.append({"fold": int(group["fold"].iloc[0]), "pct": pct, "n": n,
                            "k": k, "misses": int(y.sum()), **hits})
    if not records:
        raise ValueError(f"같은 학습자와 시각에 단어가 {MIN_GROUP}개 이상인 묶음을 찾을 수 없습니다.")
    groups = pd.DataFrame(records)
    summary = []
    for pct in RATIOS:
        selected = groups[groups["pct"] == pct]
        total = int(selected["k"].sum())
        baseline, expected = random_baseline(
            selected["n"].to_numpy(), selected["misses"].to_numpy(), selected["k"].to_numpy())
        for method in (*METHODS, "random"):
            hits = baseline if method == "random" else int(selected[method].sum())
            summary.append({"pct": pct, "method": method, "groups": len(selected),
                            "selected": total, "hits": hits, "hit_pct": 100 * hits / total,
                            "vs_random_pp": 100 * (hits - baseline) / total,
                            "random_expected_hits": expected})
    return pd.DataFrame(summary), groups, len(users)


def probability_errors(predictions):
    """확률을 주는 세 방법만 비교한다. 오답은 1, 정답은 0이다."""
    days = predictions["gap_s"] / DAY
    intervals = {
        "1-14": (days >= 1) & (days <= 14),
        "1-3": (days >= 1) & (days < 3),
        "3-7": (days >= 3) & (days < 7),
        "7-14": (days >= 7) & (days <= 14),
    }
    rows = []
    for period, mask in intervals.items():
        data = predictions[mask]
        if data.empty:
            if period == "1-14":
                raise ValueError("1~14일 사이의 평가 기록이 없습니다.")
            continue
        for method in PROBABILITIES:
            mse = ((data[method] - data["miss"]) ** 2).mean()
            rows.append({"days": period, "method": method, "rows": len(data), "mse": mse,
                         "mean_predicted": data[method].mean(), "actual_rate": data["miss"].mean()})
    return pd.DataFrame(rows)
