"""영어 단어 복습 기록으로 추천 방식 5개를 비교하고 모델 계수를 저장한다."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import platform
from datetime import datetime
from importlib.metadata import version
from zipfile import ZipFile, ZIP_DEFLATED

import numpy as np
import pandas as pd

from evaluate import (FOLDS, MIN_GROUP, NAMES, RATIOS, SEED, TRIALS,
                      cross_validate, probability_errors, ranking)
from recall_models import FEATURES, INPUTS, fit_models

ROOT = Path(__file__).resolve().parents[1]


def load_data(raw):
    required = ["learner", "at", "gap_s", "right", "wrong", "miss"]
    data = pd.read_csv(io.BytesIO(raw), encoding="utf-8-sig")
    if not set(required).issubset(data.columns):
        raise ValueError("전처리한 observations.csv의 열 구성을 확인하세요.")
    data = data[required].apply(pd.to_numeric, errors="raise")
    values = data.to_numpy(dtype=float)
    if not np.isfinite(values).all() or (values < 0).any() or (values % 1 != 0).any():
        raise ValueError("결측값, 음수 또는 정수가 아닌 값이 있습니다.")
    data = data.astype("int64")
    if not data["miss"].isin([0, 1]).all() or (data["right"] + data["wrong"] <= 0).any():
        raise ValueError("오답 표시 또는 이전 학습 횟수를 확인하세요.")
    if data["learner"].nunique() < FOLDS:
        raise ValueError("학습자가 너무 적어 5겹 교차검증을 할 수 없습니다.")
    return data


def summary_text(data, ranks, errors, eligible_users):
    lines = ["Memory Fit   복습 추천 방식 비교", "",
             f"전체 기록 {len(data):,}건 / 학습자 {data['learner'].nunique():,}명",
             f"실제 오답 {data['miss'].sum():,}건 / 전체 오답률 {data['miss'].mean():.2%}",
             f"학습자 단위 {FOLDS}겹 교차검증 / 매 회차 학습자 중복 검사 통과",
             f"순위 비교 {eligible_users:,}명 / {int(ranks['groups'].iloc[0]):,}개 묶음",
             "", "1. 추천 목록에 포함된 실제 오답 비율 (높을수록 더 많이 찾음)"]
    for pct in RATIOS:
        part = ranks[ranks["pct"] == pct]
        lines.append(f"\n상위 {pct}%   방법마다 {int(part['selected'].iloc[0]):,}건 선택")
        for row in part.itertuples(index=False):
            hits = f"{row.hits:,.2f}" if row.method == "random" else f"{row.hits:,.0f}"
            lines.append(f"  {NAMES[row.method]}   {hits}건   {row.hit_pct:.3f}%")
    lines += ["", f"무작위 결과는 {TRIALS:,}회 평균이다.",
              "", "2. 이전 학습 후 1~14일에 관측한 오답 확률의 평균제곱오차 (낮을수록 좋음)"]
    for row in errors[errors["days"] == "1-14"].itertuples(index=False):
        lines.append(f"  {NAMES[row.method]}   {row.mse:.6f}   ({row.rows:,}건)")
    lines += ["", "실제 관측 시점의 예측 성능만 평가했다. 장기 암기 효과는 별도 검증이 필요하다."]
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, default=ROOT / "data" / "observations.csv")
    parser.add_argument("--expected-sha256", help="확인한 CSV의 해시")
    args = parser.parse_args()
    raw = args.csv.read_bytes().replace(b"\r\n", b"\n")
    digest = hashlib.sha256(raw).hexdigest()
    if args.expected_sha256 and digest != args.expected_sha256:
        raise ValueError("입력 확인 후 CSV가 변경되었습니다. 파일을 확인하고 다시 실행하세요.")
    print("[1/4] 전처리 자료 확인", flush=True)
    data = load_data(raw)
    print("[2/4] 학습자별로 분리한 학습 및 평가", flush=True)
    pred, folds, models = cross_validate(data)
    print("[3/4] 다섯 가지 순위와 세 가지 확률 예측 비교", flush=True)
    ranks, groups, eligible_users = ranking(pred)
    errors = probability_errors(pred)
    # 각 비율에서 다섯 방식이 같은 개수의 단어를 선택했는지 확인한다.
    if len(ranks) != len(RATIOS) * len(NAMES) or (ranks.groupby("pct")["selected"].nunique() != 1).any():
        raise ValueError("방식별 추천 개수가 맞지 않습니다.")
    if not ranks["hit_pct"].between(0, 100).all() or not errors["mse"].between(0, 1).all():
        raise ValueError("비율 또는 평균제곱오차의 범위를 확인하세요.")
    summary = summary_text(data, ranks, errors, eligible_users)
    # 평가가 끝나야 전체 자료를 사용하는 모델을 별도로 학습한다.
    print("[4/4] 앱에서 사용할 계수 학습 및 결과 저장", flush=True)
    model = fit_models(data[INPUTS], data["miss"].to_numpy(dtype=int))
    metadata = {
        "method_names": NAMES, "tie_break": "input_order",
        "python": platform.python_version(), "os": platform.system(),
        "packages": {p: version(p) for p in ["numpy", "pandas", "scipy", "scikit-learn"]},
        "data_sha256": digest,
        "records": len(data), "users": int(data["learner"].nunique()),
        "rank_users": eligible_users, "features": FEATURES, "seed": SEED, "folds": FOLDS,
        "min_group": MIN_GROUP, "ratios_percent": RATIOS, "random_trials": TRIALS,
    }
    dest = ROOT / "results" / "model_comparison" / datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    dest.mkdir(parents=True)
    (dest / "summary.txt").write_text(summary, encoding="utf-8")
    for name, table in [("ranking", ranks), ("probability_error", errors),
                        ("folds", folds), ("group_counts", groups)]:
        table.to_csv(dest / (name + ".csv"), index=False, encoding="utf-8-sig")
    for name, info in [("model", model), ("fold_models", models), ("run_info", metadata)]:
        (dest / (name + ".json")).write_text(
            json.dumps(info, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
    # 이 실행에서 만든 집계표와 모델 정보만 묶는다. 원본 CSV는 포함하지 않는다.
    files = sorted(dest.iterdir())
    with ZipFile(dest / "review.zip", "w", compression=ZIP_DEFLATED) as archive:
        for file in files:
            archive.write(file, file.name)
    print("\n" + summary)
    print("검토용 파일", dest / "review.zip")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, OverflowError) as exc:
        raise SystemExit(f"실행 중단 — {exc}")
