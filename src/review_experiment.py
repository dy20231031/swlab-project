"""실제 앱의 복습일 규칙과 기존 교차검증에서 놓친 오답을 분석한다."""
import hashlib
import json
from pathlib import Path
import sys

import numpy as np
import pandas as pd
from scipy.special import expit

from evaluate import METHODS, learner_folds, selection_size
from recall_models import DAY, INPUTS, features, predict
from train import load_data

THRESHOLDS = (8, 10, 12)
MAX_REVIEW_DAYS = 14
SIMULATION_DAYS = 30
CARDS_PER_UNIT = 100
BOOTSTRAPS = 3000
BOOTSTRAP_BATCH_SIZE = 100
INTERVAL_PERCENTILES = (2.5, 97.5)
CASE_PERCENT = 30
MINUTES_PER_DAY = DAY // 60
CSV = Path(__file__).resolve().parents[1] / "data" / "observations.csv"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def interval(model, right, wrong, missed, pct):
    """nextReview와 같은 규칙. right, wrong은 이번 응답까지 반영한 누적 횟수다."""
    w0, w1, w2, w3 = model["weights"]
    fixed = (model["intercept"] + w1*np.log1p(right) + w2*np.log1p(wrong)
             + w3*right/(right+wrong))
    days = np.full(len(right), MAX_REVIEW_DAYS, dtype=int)
    days[missed] = 1
    undecided = ~missed
    for n in range(1, MAX_REVIEW_DAYS+1):
        risk = expit(fixed + w0*np.log1p(n * MINUTES_PER_DAY))
        reached = undecided & (risk >= pct/100)
        days[reached] = n
        undecided &= ~reached
    # 상한에 걸린 경우와 14일째 실제로 기준에 도달한 경우를 분리한다.
    return days, undecided


def simulate(model, right, wrong, first, pct, draws, error_rate):
    """오늘은 0일. 30일간 새 단어를 추가하지 않고 예정된 단어를 모두 복습한다."""
    correct_counts, wrong_counts, due = right.copy(), wrong.copy(), first.copy()
    count = np.zeros(len(correct_counts), dtype=int)
    series = []
    for day in range(1, SIMULATION_DAYS+1):
        due_ids = np.flatnonzero(due == day)
        series.append(CARDS_PER_UNIT * len(due_ids) / len(due))
        # 어느 기준을 쓰든 같은 가상 카드의 k번째 미래 응답에는 같은 난수를 쓴다.
        miss = draws[count[due_ids], due_ids] < error_rate
        count[due_ids] += 1
        correct_counts[due_ids] += ~miss
        wrong_counts[due_ids] += miss
        due[due_ids] += interval(model, correct_counts[due_ids], wrong_counts[due_ids], miss, pct)[0]
    require(np.all(due > SIMULATION_DAYS) and np.isclose(sum(series), CARDS_PER_UNIT*count.mean()),
            "모의 복습 일정 또는 합계가 맞지 않습니다.")
    return np.array(series)


def schedules(data, app, seed):
    miss = data.miss.to_numpy(dtype=bool)
    correct_counts = data.right.to_numpy() + (~miss).astype(int)
    wrong_counts = data.wrong.to_numpy() + miss.astype(int)
    draws = np.random.default_rng(seed).random((SIMULATION_DAYS, len(data)))
    summary, bins, load, previous = [], [], [], None
    for pct in THRESHOLDS:
        days, capped = interval(app, correct_counts, wrong_counts, miss, pct)
        require(np.all(days[miss] == 1) and np.all((1 <= days) & (days <= MAX_REVIEW_DAYS)), "복습일 범위 오류")
        require(previous is None or np.all(previous <= days), "기준을 높였는데 복습일이 앞당겨졌습니다.")
        previous = days
        for day in range(1, MAX_REVIEW_DAYS+1):
            count = int(np.sum(days == day))
            bins.append(dict(threshold_pct=pct, day=day, records=count, share_pct=100*count/len(data)))
        standard = simulate(app, correct_counts, wrong_counts, days, pct, draws, miss.mean())
        perfect = simulate(app, correct_counts, wrong_counts, days, pct, draws, 0)
        for day, (standard_load, perfect_load) in enumerate(zip(standard, perfect), 1):
            load.append(dict(threshold_pct=pct, day=day, reviews_per_100=standard_load, all_correct_per_100=perfect_load))
        summary.append(dict(threshold_pct=pct, records=len(data), mean_days=days.mean(),
                            tomorrow_count=(days == 1).sum(), tomorrow_pct=100*np.mean(days == 1),
                            day14_count=(days == MAX_REVIEW_DAYS).sum(), day14_pct=100*np.mean(days == MAX_REVIEW_DAYS),
                            capped_count=capped.sum(), forced_tomorrow=miss.sum(),
                            daily_per_100=standard.mean(), all_correct_daily=perfect.mean()))
    return pd.DataFrame(summary), pd.DataFrame(bins), pd.DataFrame(load)


def held_out(data, folder, meta):
    """같은 난수 시드로 평가 대상 학습자를 복원하고 각 회차에 저장한 모델을 불러온다."""
    models = read_json(folder / "fold_models.json")
    audit = pd.read_csv(folder / "folds.csv").set_index("fold")
    parts = []
    for fold, train_users, test_users in learner_folds(data, meta["folds"], meta["seed"]):
        part = data[data.learner.isin(test_users)].copy()
        require(not part.learner.isin(train_users).any() and len(part) == audit.loc[fold, "test_rows"]
                and part.learner.nunique() == audit.loc[fold, "test_users"], f"{fold}회차 분할 불일치")
        scores = predict(part[INPUTS], models[str(fold)])
        parts.append(part.assign(fold=fold, **scores))
    out = pd.concat(parts)
    require(out.index.sort_values().equals(data.index), "평가에 누락 또는 중복이 있습니다.")
    out["row_id"] = out.index + 1  # 제목 행을 제외한 전처리 CSV 번호
    window = out[out.gap_s.between(DAY, MAX_REVIEW_DAYS * DAY)]
    old = pd.read_csv(folder / "probability_error.csv")
    ref = old[(old.days == "1-14") & (old.method == "logit")].iloc[0]
    require(len(window) == ref["rows"] and np.isclose(((window.logit-window.miss)**2).mean(),
            ref.mse, atol=1e-12, rtol=0), "기존 1~14일 MSE가 재현되지 않습니다.")
    return out


def rank_candidates(pred, meta):
    same_time = ["learner", "at"]
    n = pred.groupby(same_time, sort=False).miss.transform("size")
    rows = pred.loc[n >= meta["min_group"]].copy()
    rows["n"] = n.loc[rows.index]
    group = rows.groupby(same_time, sort=False)
    rows["group"] = group.ngroup() + 1
    # 원래 실험의 안정 정렬과 동일하게 동점에는 입력 순서를 유지한다.
    for method in METHODS:
        rows[method+"_rank"] = group[method].rank(method="first", ascending=False).astype(int)
    require(rows.learner.nunique() == meta["rank_users"], "평가 학습자 수가 다릅니다.")
    return rows


def cluster_interval(frame, seed):
    """같은 학습자의 모든 묶음을 두 방법에 함께 재추출한다."""
    agg = frame.groupby("learner")[["logit", "history", "k"]].sum().to_numpy()
    rng = np.random.default_rng(seed)
    diff = []
    for start in range(0, BOOTSTRAPS, BOOTSTRAP_BATCH_SIZE):
        batch = rng.integers(len(agg), size=(min(BOOTSTRAP_BATCH_SIZE, BOOTSTRAPS - start),len(agg)))
        total = agg[batch].sum(axis=1)
        diff.extend(100*(total[:, 0]-total[:, 1])/total[:, 2])
    return np.percentile(diff, INTERVAL_PERCENTILES)


def ranking_summary(rows, folder, meta):
    baseline = pd.read_csv(folder / "group_counts.csv")
    output, folds = [], []
    for pct in meta["ratios_percent"]:
        k = selection_size(rows.n, pct)
        selected = rows.logit_rank <= k
        hist = rows.history_rank <= k
        miss = rows.miss == 1
        stats = rows[["group","learner","fold","n","miss"]].assign(k=k)
        for method in METHODS:
            stats[method] = ((rows[method+"_rank"] <= k) & miss).astype(int)
        groups = stats.groupby("group",sort=False).agg(
            learner=("learner","first"), fold=("fold","first"), n=("n","first"),
            k=("k","first"), misses=("miss","sum"), time=("time","sum"),
            history=("history","sum"), logit=("logit","sum"), curve=("curve","sum"))
        ref = baseline[baseline.pct == pct].drop(columns=["pct"])
        require(np.array_equal(groups[ref.columns].to_numpy(),ref.to_numpy()),
                f"상위 {pct}% 묶음별 결과가 기존 실험과 다릅니다.")
        diff = groups.logit-groups.history
        lo,hi = cluster_interval(groups,meta["seed"])
        found, chosen = int((selected & miss).sum()), int(selected.sum())
        output.append(dict(top_pct=pct, candidates=len(rows), actual_misses=int(miss.sum()),
            selected=chosen, hits=found, selected_correct=chosen-found,
            missed_outside=int(miss.sum())-found, precision_pct=100*found/chosen,
            recall_pct=100*found/miss.sum(), history_hits=groups.history.sum(),
            both_hits=int((selected & hist & miss).sum()), logit_only=int((selected & ~hist & miss).sum()),
            history_only=int((~selected & hist & miss).sum()), net_hits=diff.sum(),
            groups=len(groups), wins=(diff>0).sum(), ties=(diff==0).sum(), losses=(diff<0).sum(),
            difference_pp=100*diff.sum()/chosen, lower_pp=lo, upper_pp=hi))
        for f,part in groups.groupby("fold"):
            folds.append(dict(top_pct=pct,fold=f,selected=part.k.sum(),logit_hits=part.logit.sum(),
                              history_hits=part.history.sum(),net_hits=part.logit.sum()-part.history.sum()))
    return pd.DataFrame(output),pd.DataFrame(folds)


def examples(rows):
    """상위 30%에서 설명용 사례를 고른다. 결과를 확인한 뒤 선택한 사례다."""
    table = rows.assign(k=selection_size(rows.n, CASE_PERCENT))
    chosen, miss = table.logit_rank <= table.k, table.miss == 1
    history = table.history_rank <= table.k
    left, right = table[chosen & ~miss], table[~chosen & miss]
    selected = [
        ("추천한 정답 중 예측값 최대",left.nlargest(1,"logit")),
        ("놓친 오답 중 예측값 최소",right.nsmallest(1,"logit")),
    ]
    gap = ((chosen & miss).astype(int)-(history & miss).astype(int)).groupby(table.group).sum()
    losers = gap[gap<0]
    if len(losers):
        g = losers.idxmin()
        selected.extend([
            ("회귀만 고른 정답",table[(table.group==g) & chosen & ~miss & ~history].nsmallest(1,"logit_rank")),
            ("과거 오답률만 고른 오답",table[(table.group==g) & history & miss & ~chosen].nsmallest(1,"history_rank"))])
    # 같은 묶음, 같은 입력의 경계 동점 중 실제 정오답은 달랐던 경우
    keys = ["group","gap_s","right","wrong"]
    pair = left.drop_duplicates(keys).merge(right.drop_duplicates(keys),on=keys,suffixes=("_a","_b"))
    if not pair.empty:
        selected.extend([
            ("동일 입력으로 추천된 정답",table[table.row_id==pair.iloc[0].row_id_a]),
            ("동일 입력으로 빠진 오답",table[table.row_id==pair.iloc[0].row_id_b])])
    cases = pd.concat([part.assign(case=name) for name,part in selected])
    cols = ["case","row_id","fold","group","n","k","gap_s","right","wrong","logit",
            "logit_rank","history","history_rank","miss"]
    return cases[cols],len(pair)


def experience(rows):
    result = []
    seen = rows.right + rows.wrong
    for label,keep in [("1",seen==1),("2-4",seen.between(2,4)),("5-9",seen.between(5,9)),("10+",seen>=10)]:
        part = rows[keep]
        if part.empty:
            continue
        miss = part.miss==1
        hit = part.logit_rank<=selection_size(part.n, CASE_PERCENT)
        result.append(dict(prior_attempts=label, records=len(part), mean_prediction_pct=100*part.logit.mean(),
                           actual_miss_pct=100*part.miss.mean(), mse=((part.logit-part.miss)**2).mean(),
                           actual_misses=int(miss.sum()), selected=int(hit.sum()), hits=int((miss&hit).sum()),
                           missed_outside=int((miss&~hit).sum()),
                           recall_pct=100*(miss&hit).sum()/miss.sum() if miss.sum() else None))
    return pd.DataFrame(result)


def explain_pair(cases, folder):
    """실제 역전 사례에서 네 입력이 '회귀만 선택한 행 - 과거 오답률만 선택한 행'에 미친 영향."""
    pair = cases[cases.case.isin(["회귀만 고른 정답","과거 오답률만 고른 오답"])]
    if len(pair) != 2:
        return []
    a,b = pair.itertuples(index=False)
    require(a.fold == b.fold and a.group == b.group, "사례 묶음 불일치")
    weights = read_json(folder / "fold_models.json")[str(a.fold)]["weights"]
    f = features(pair)
    contributions = (f[0]-f[1])*weights
    log_odds = lambda p: np.log(p/(1-p))
    require(np.isclose(contributions.sum(),log_odds(a.logit)-log_odds(b.logit)),
            "예시의 회귀 점수 차이가 맞지 않습니다.")
    return contributions.tolist()


def interval_section(summary):
    by_threshold = summary.set_index("threshold_pct")
    text = [
        "1. 다음 복습일은 얼마나 달라지는가?",
        "앱의 최종 계수로 각 관측 행의 이번 답을 누적 횟수에 반영한 다음, 1~14일 뒤 오답 확률을 계산했다.",
        "오답은 다음 날로 고정했다. 정답은 기준에 처음 도달한 날에 배정하고 미도달 시 14일로 제한했다.",
        "자료에 힌트 열이 없어 힌트를 쓰지 않았다고 가정했다. 복습 기록만 포함하므로 새 단어 등록은 제외했다.",
        "각 기준을 같은 기록에 적용했다. 계산한 날짜는 실제 학습자가 돌아온 날짜와 다를 수 있다.", "",
        "기준    평균 간격    다음 날    14일 뒤    하루 평균 복습량(100개당)    이후 모두 정답일 때",
    ]
    for x in summary.itertuples():
        text.append(f"{x.threshold_pct:2d}%     {x.mean_days:5.2f}일     {x.tomorrow_pct:5.2f}%     "
                    f"{x.day14_pct:5.2f}%         {x.daily_per_100:5.2f}회                   {x.all_correct_daily:5.2f}회")
    text += [
        "",f"10%에서 14일 뒤로 배정된 {by_threshold.loc[10,'day14_count']:,.0f}건 중 {by_threshold.loc[10,'capped_count']:,.0f}건은 "
        "14일까지도 기준에 도달하지 않아 상한을 적용했다.",
        f"10%의 모의 하루 복습량은 8%보다 {by_threshold.loc[8,'daily_per_100']-by_threshold.loc[10,'daily_per_100']:.2f}회 적고 "
        f"12%보다 {by_threshold.loc[10,'daily_per_100']-by_threshold.loc[12,'daily_per_100']:.2f}회 많았다.",
        "현재 앱의 10%는 세 설정 중 복습량이 중간이었다. 개인별 장기 기억에 최적인지는 확인하지 않았다.",
    ]
    return text


def simulation_section(meta, error_rate):
    return [
        "", "2. 30일 모의실험 방법",
        f"기록 {meta['records']:,}건을 각각 독립적인 가상 카드의 시작 상태로 간주하고 같은 날에 시작했다.",
        "같은 단어도 여러 번 기록될 수 있으므로 이 결과만으로 실제 개인별 복습량을 알 수 없다.",
        "새 단어 추가, 미루기, 힌트, 일일 시간 제한 없이 모든 예정 복습을 수행하고 결과에 따라 일정을 다시 계산했다.",
        f"미래에는 매번 독립적으로 전체 관측 오답률 {error_rate:.4%}를 적용했다. 기준별로 같은 카드의 같은 회차에는 같은 난수를 썼다.",
        f"난수 시드 {meta['seed']}. 30일 복습 총횟수를 시작 카드 수로 나누고 100을 곱한 뒤 30으로 나눴다.",
        "시간 간격에 따라 실제 정답률이 달라지는 효과는 가정하지 않았다. 이후 모두 정답인 경우도 따로 계산했다.",
        "14일과 28일에 복습이 몰린 데에는 시작 날짜를 맞추고 복습 간격을 14일로 제한한 조건이 영향을 준다.",
    ]


def ranking_section(meta, ranks, folds):
    comparison = ranks.loc[ranks.top_pct == CASE_PERCENT].iloc[0]
    text = [
        "", "3. 실제 오답을 얼마나 찾았는가?",
        "지금부터는 기록에 남은 실제 정오답을 사용한다. 상위 10%는 추천할 단어의 비율이고, 앞의 10%는 복습일을 정하는 오답 확률 기준이다.",
        "학습자 단위 5겹 분할을 복원하고 각 학습자가 학습에 참여하지 않은 회차의 계수로만 평가했다.",
        f"동일 학습자와 동일 시각에 후보가 {meta['min_group']}개 이상인 {int(comparison.groups):,}개 묶음, "
        f"{meta['rank_users']:,}명, {int(comparison.candidates):,}건 중 실제 오답은 {int(comparison.actual_misses):,}건이다.",
        "각 묶음에서 추천 수의 소수점 아래는 버렸다. 예측값이 같을 때는 입력 순서를 유지했다.",
        "정밀도는 추천 목록에서 실제 오답인 비율이다. 재현율은 전체 실제 오답 중 추천 목록에 포함된 비율이다.",
    ]
    for x in ranks.itertuples():
        text += [f"상위 {x.top_pct}%    {x.selected:,}건 중 오답 {x.hits:,}건    목록 밖 오답 {x.missed_outside:,}건"
                 f"    정밀도 {x.precision_pct:.3f}%    재현율 {x.recall_pct:.2f}%",
                 f"  과거 오답률 대비 정밀도 차이 {x.difference_pp:+.3f}%p    95% 구간 [{x.lower_pp:+.3f}, {x.upper_pp:+.3f}]%p"]
        sub = folds.loc[folds.top_pct == x.top_pct, "net_hits"]
        text.append(f"  로지스틱 회귀가 앞선 회차 {int((sub > 0).sum())}/{len(sub)}회    "
                    f"회차별 발견 수 차이 {int(sub.min()):+d}건 ~ {int(sub.max()):+d}건")
    if list(ranks.loc[ranks.lower_pp > 0, "top_pct"]) == [CASE_PERCENT] and (ranks.upper_pp > 0).all():
        text.append("상위 10%와 20%에서는 정밀도 차이의 95% 구간에 0이 들어갔다. 상위 30%에서만 구간 전체가 0보다 높았다.")
    text += [
        f"학습자 {meta['rank_users']}명을 복원 추출해 같은 학습자의 모든 묶음을 함께 집계했다. {BOOTSTRAPS:,}회 반복한 백분위 구간이다.",
        "두 방법에 같은 학습자 표본을 사용했다. 모델을 다시 학습하지 않았으므로 학습 변동은 포함하지 않는다.",
        "각 구간은 탐색용으로 제시했다. 여러 추천 비율을 동시 검정한 결과로 해석하지 않는다.",
        f"상위 30%에서 두 방식이 함께 찾은 오답은 {int(comparison.both_hits):,}건, 회귀만 찾은 오답은 {int(comparison.logit_only):,}건, "
        f"과거 오답률만 찾은 오답은 {int(comparison.history_only):,}건이다.",
        f"회귀가 앞선 묶음 {int(comparison.wins):,}개, 발견 수가 같은 묶음 {int(comparison.ties):,}개, 뒤진 묶음 {int(comparison.losses):,}개.",
        f"따라서 상위 30%의 발견 수 차이는 {int(comparison.hits):,} - {int(comparison.history_hits):,} = {int(comparison.net_hits):+d}건이다.",
    ]
    return text


def failure_section(cases, prior, info):
    text = [
        "", "4. 실패 사례와 개선 방향",
        "후보를 점수순으로 정렬한 뒤 상위 30%의 선택 여부를 분석했다. 확률값 자체에 별도의 이진 분류 기준을 적용하지 않았다.",
        "행 번호는 observations.csv에서 제목 행을 뺀 1부터 시작한다. 아래 행들은 설명을 위해 결과를 확인한 뒤 골랐다.",
    ]
    for x in cases.itertuples():
        text.append(f"{x.case}   {x.row_id:,}행   이전 {x.right}회 정답, {x.wrong}회 오답   "
                    f"{x.gap_s:,}초 경과   예측 {x.logit:.2%}   {x.logit_rank}/{x.n}위   {x.k}개 선택")
    if info["effects"]:
        text += ["회귀가 가장 많이 뒤진 묶음 중 첫 묶음에서 서로 다르게 선택한 두 행을 비교했다.",
                 "회귀만 고른 정답에서 과거 오답률만 고른 오답을 뺀 로그 오즈 차이에 각 변수가 기여한 값이다.",
                 "  " + "    ".join(f"{k} {d:+.3f}" for k,d in zip(
                     ["경과 시간","누적 정답","누적 오답","정답률"], info["effects"]))]
        a, b = cases[cases.case.isin(["회귀만 고른 정답", "과거 오답률만 고른 오답"])].itertuples()
        text.append(f"과거 오답률은 각각 {a.history:.2%}, {b.history:.2%}다. "
                    "양수인 항목은 첫 번째 기록을 더 높은 순위로 올리고 음수인 항목은 낮춘다.")
        text.append("이 비교는 모델이 두 기록을 정렬한 이유를 보여 준다. 학습자가 실제로 틀린 이유는 기록만으로 알 수 없다.")
    text += [f"같은 묶음에서 입력이 같아도 정답이 선택되고 오답은 빠진 경우가 {info['ties']}개 동점 집단에 있었다.",
             "현재 입력에는 단어 난이도와 최근 연속 오답 여부가 없다. 추가 정보를 수집한 뒤 같은 학습자 분할로 개선 여부를 검증할 수 있다."]
    for x in prior.itertuples():
        if pd.notna(x.recall_pct):
            text.append(f"이전 풀이 {x.prior_attempts}회    실제 오답 {x.actual_misses:,}건 중 {x.hits:,}건 발견    재현율 {x.recall_pct:.2f}%")
    text += [
        "풀이 횟수에 따라 후보 구성도 달라지므로 차이의 원인을 횟수 하나로 단정하기 어렵다.",
        "실제 장기 기억 효과를 비교하려면 서로 다른 기준으로 학습한 뒤 같은 지연 시간에 별도 시험을 실시해야 한다.",
    ]
    return text


def report(meta, summary, ranks, folds, cases, prior, info):
    text = [
        "Memory Fit   복습 기준값 비교와 추천 실패 사례", "",
        f"실험 폴더 {info['run']}    기록 {meta['records']:,}건    학습자 {meta['users']:,}명",
        "재실행   py src/analyze_reviews.py",
        "강의 연계   7강 기계학습을 응용한 로지스틱 회귀로 오답 위험을 예측하고, 5강 난수로 미래 응답을 모의 생성했다.", "",
        *interval_section(summary),
        *simulation_section(meta, info["error_rate"]),
        *ranking_section(meta, ranks, folds),
        *failure_section(cases, prior, info),
        "", "데이터   Duolingo 공개 학습 기록 https://doi.org/10.7910/DVN/N8XJME",
        "표본   https://github.com/VKwongData/Duolingo   CC BY-NC 4.0",
        "원본에서 영어 복습 기록을 선별한 프로젝트의 전처리 자료와 저장 모델을 사용했다.",
        "입력 CSV SHA-256 (LF)   "+meta["data_sha256"]]
    return "\n".join(text)+"\n"


def main(folder, dest):
    meta = read_json(folder/"run_info.json")
    raw = CSV.read_bytes().replace(b"\r\n", b"\n")
    require(hashlib.sha256(raw).hexdigest()==meta["data_sha256"], "입력 자료가 바뀌었습니다.")
    data = load_data(raw)
    require(len(data)==meta["records"] and data.learner.nunique()==meta["users"], "자료 크기 불일치")
    print("[1/4] 앱 계수로 기준값 3종과 30일 복습량 계산", flush=True)
    summary, bins, load = schedules(data, read_json(folder/"model.json"), meta["seed"])
    print("[2/4] 학습자별 평가 모델 복원 및 기존 집계 대조", flush=True)
    rows = rank_candidates(held_out(data,folder,meta),meta)
    ranks, folds = ranking_summary(rows,folder,meta)
    print("[3/4] 추천에서 제외된 오답과 동점 사례 추적", flush=True)
    cases, ties = examples(rows)
    prior = experience(rows)
    require(prior.hits.sum() == ranks.loc[ranks.top_pct == CASE_PERCENT, "hits"].iloc[0], "이력별 오답 합계 오류")
    info = dict(run=folder.name, thresholds_pct=THRESHOLDS, max_interval=MAX_REVIEW_DAYS,
                simulation_days=SIMULATION_DAYS, normalized_cards=CARDS_PER_UNIT, tie_break=meta["tie_break"],
                error_rate=data.miss.mean(), seed=meta["seed"], ties=ties,
                effects=explain_pair(cases,folder), bootstraps=BOOTSTRAPS, users=meta["rank_users"],
                all_users=meta["users"], min_group=meta["min_group"], data_sha256=meta["data_sha256"])
    outputs = {"thresholds":summary,"interval_days":bins,"daily_load":load,"ranking_errors":ranks,
               "fold_differences":folds,"failure_cases":cases,"prior_attempts":prior}
    for name, table in outputs.items():
        table.to_csv(dest/(name+".csv"),index=False,encoding="utf-8-sig",float_format="%.10g")
    (dest/"analysis_info.json").write_text(json.dumps(info,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    (dest/"summary.txt").write_text(report(meta,summary,ranks,folds,cases,prior,info),encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[1]),Path(sys.argv[2]))
