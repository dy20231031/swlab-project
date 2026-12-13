"""Memory Fit 실험 결과를 읽어 그래프를 만든다. 모델 학습과 예측은 실행하지 않는다.

프로젝트 루트에서 실행
  py src/visualize_results.py
  py src/visualize_results.py --run 20261213_035730_259912
  py src/visualize_results.py --check
"""
import argparse
from collections import Counter
import csv
from pathlib import Path
import json
import math
import os
import subprocess
import sys
import venv

ROOT = Path(__file__).resolve().parents[1]
RUNS = ROOT / "results" / "model_comparison"
OUTPUT = ROOT / "results" / "figures"
FILES = ("ranking.csv", "probability_error.csv", "folds.csv", "group_counts.csv", "run_info.json")
METHODS = ("logit", "history", "curve", "time", "random")
PERIODS = ("1-3", "3-7", "7-14", "1-14")


def choose_run(name):
    """시간순으로 정렬한 폴더에서 필요한 파일이 모두 갖춰진 실행을 고른다."""
    if not RUNS.is_dir():
        raise ValueError(f"모델 비교 결과 폴더가 없습니다. {RUNS}")
    candidates = [d for d in RUNS.iterdir() if d.is_dir() and (name is None or d.name == name)]
    for folder in sorted(candidates, key=lambda p: p.name, reverse=True):
        if all((folder / f).is_file() for f in FILES):
            return folder
    raise ValueError(f"입력 파일이 모두 있는 폴더를 찾지 못했습니다. {RUNS / (name or '')}")


def read_results(folder):
    """비율별 합계와 회차별 집계가 같은지 확인한 다음 시각화에 쓸 값만 정리한다."""
    def table(name):
        with (folder / name).open(encoding="utf-8-sig", newline="") as stream:
            return list(csv.DictReader(stream))

    meta = json.loads((folder / "run_info.json").read_text(encoding="utf-8-sig"))
    ratios = meta["ratios_percent"]
    if ratios != [10, 20, 30]:
        raise ValueError("이 그래프에는 10%, 20%, 30% 추천 실험 결과가 필요합니다.")
    folds = table("folds.csv")
    fold_ids = sorted(int(x["fold"]) for x in folds)
    if fold_ids != [1, 2, 3, 4, 5] or any(int(f["overlap"]) != 0 for f in folds):
        raise ValueError("학습자 중복 여부와 교차검증 회차를 확인하세요.")
    if (sum(int(f["test_rows"]) for f in folds) != meta["records"] or
            sum(int(f["test_users"]) for f in folds) != meta["users"]):
        raise ValueError("평가 기록 수 또는 학습자 수가 실행 정보와 다릅니다.")

    grouped = {(p, f): Counter() for p in ratios for f in fold_ids}
    for row in table("group_counts.csv"):
        key = int(row["pct"]), int(row["fold"])
        n, k = int(row["n"]), int(row["k"])
        if n < meta["min_group"] or k != n * key[0] // 100:
            raise ValueError("묶음별 추천 수가 실험 조건과 다릅니다.")
        grouped[key].update({"groups": 1, "selected": k,
                             **{m: int(row[m]) for m in METHODS[:-1]}})
    ranks, errors = {}, {}
    for row in table("ranking.csv"):
        p, method = int(row["pct"]), row["method"]
        if method not in METHODS or p not in ratios or (p, method) in ranks:
            raise ValueError("추천 방식과 비율의 조합을 확인하세요.")
        data = {key: float(row[key]) for key in ("hits", "selected", "groups", "hit_pct")}
        totals = sum((grouped[p, f] for f in fold_ids), Counter())
        if (totals["groups"] != data["groups"] or totals["selected"] != data["selected"]
                or (method != "random" and totals[method] != data["hits"])
                or not 0 <= data["hits"] <= data["selected"] or data["selected"] == 0
                or not math.isclose(100 * data["hits"] / data["selected"], data["hit_pct"])):
            raise ValueError(f"추천 집계가 일치하지 않습니다. {p}% {method}")
        ranks[p, method] = data
    for row in table("probability_error.csv"):
        key = row["days"], row["method"]
        if key in errors or key[0] not in PERIODS or key[1] not in METHODS[:3]:
            raise ValueError("확률 평가 방식과 기간을 확인하세요.")
        values = {k: float(row[k]) for k in ("mse", "actual_rate", "mean_predicted")}
        if not all(0 <= x <= 1 for x in values.values()):
            raise ValueError("확률 또는 평균제곱오차의 범위를 확인하세요.")
        errors[key] = dict(values, rows=int(row["rows"]))
    if len(ranks) != 15 or len(errors) != 12:
        raise ValueError("추천 성능 15행과 확률 예측 12행이 모두 필요합니다.")
    for period in PERIODS:
        if len({(errors[period,m]["rows"], errors[period,m]["actual_rate"]) for m in METHODS[:3]}) != 1:
            raise ValueError("방식별 확률 평가 대상이 다릅니다.")
    for method in METHODS[:3]:
        bins = [errors[period,method] for period in PERIODS[:-1]]
        total = errors["1-14",method]
        if total["rows"] != sum(b["rows"] for b in bins) or total["rows"] == 0:
            raise ValueError("날짜 구간별 평가 기록 수가 맞지 않습니다.")
        for key in ("mse", "actual_rate", "mean_predicted"):
            mean = sum(b["rows"]*b[key] for b in bins) / total["rows"]
            if not math.isclose(mean, total[key], abs_tol=1e-10):
                raise ValueError("구간별 결과와 1~14일 전체 결과가 다릅니다.")
    return meta, ranks, errors, grouped


def run_plots(folder):
    """시각화 전용 환경을 사용해 기존 학습 패키지 버전을 유지한다."""
    env = ROOT / "local" / f"figures_{sys.version_info.major}{sys.version_info.minor}"
    python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    spec = ROOT / "requirements-visualization.txt"
    stamp = env / "installed.txt"
    script = ROOT / "src" / "plot_comparison.py"
    if not script.is_file() or not spec.is_file():
        raise ValueError("ZIP의 src 폴더와 requirements-visualization.txt가 프로젝트에 있는지 확인하세요.")
    if not python.exists():
        print("그래프 전용 환경을 준비합니다.", flush=True)
        venv.create(env, with_pip=True)
    if not stamp.is_file() or stamp.read_bytes() != spec.read_bytes():
        print("시각화 패키지를 설치합니다. 처음에는 인터넷이 필요합니다.", flush=True)
        subprocess.run([str(python), "-m", "pip", "install", "--only-binary=:all:",
                        "-r", str(spec)], check=True)
        stamp.write_bytes(spec.read_bytes())
    subprocess.run([str(python), str(script), "--run", folder.name], check=True)


def main():
    parser = argparse.ArgumentParser(description="Memory Fit 추천 실험 시각화")
    parser.add_argument("--run", help="실행 폴더명. 생략하면 필요한 파일이 모두 있는 최신 폴더를 사용")
    parser.add_argument("--check", action="store_true", help="설치 및 그래프 생성 없이 입력만 검사")
    args = parser.parse_args()
    folder = choose_run(args.run)
    meta, ranks, errors, _ = read_results(folder)
    print(f"입력 폴더  {folder}")
    print(f"검사 통과  학습자 {meta['users']:,}명 / 기록 {meta['records']:,}건 / "
          f"추천 집계 {len(ranks)}행 / 확률 평가 {len(errors)}행", flush=True)
    if not args.check:
        run_plots(folder)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, csv.Error, subprocess.CalledProcessError) as exc:
        raise SystemExit(f"시각화 중단 — {exc}")
