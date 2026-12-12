"""Recall Me의 복습 기준값과 추천 실패 사례 분석. 프로젝트 루트에서 실행한다.

py src/analyze_reviews.py --check   입력만 검증
py src/analyze_reviews.py           분석, CSV, 요약, 그래프와 PDF 생성

기본값은 앱의 MODEL_RUN이다. 기존 학습 결과, 웹 앱, 사용자 기록은 변경하지 않는다.
"""
import argparse
import csv
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import venv
from importlib.metadata import PackageNotFoundError, version

from compare_models import DEFAULT_DATA, ROOT, prepare_python, verify_source
from visualize_results import choose_run, read_results

SRC = ROOT / "src"
OUTPUT = ROOT / "results" / "review_analysis"
FEATURES = ["log1p(gap_s/60)", "log1p(right)", "log1p(wrong)", "right/(right+wrong)"]


def inputs(run):
    if run is None:
        code = (SRC / "review_planner.js").read_text(encoding="utf-8-sig")
        match = re.search(r"""const\s+MODEL_RUN\s*=\s*['"]([\w-]+)['"]""", code)
        if not match:
            raise ValueError("앱에서 모델 폴더를 찾지 못했습니다. --run 폴더명으로 지정하세요.")
        run = match.group(1)
    folder = choose_run(run)
    print("실험 폴더 ", folder)
    digest = verify_source(DEFAULT_DATA)
    meta, _, _, _ = read_results(folder)
    if meta["data_sha256"] != digest:
        raise ValueError("전처리 CSV와 모델 학습에 사용한 자료가 다릅니다.")
    if meta["features"] != FEATURES or meta["tie_break"] != "input_order":
        raise ValueError("모델 입력 순서 또는 동점 처리 방식이 달라졌습니다.")
    app = json.loads((folder / "model.json").read_text(encoding="utf-8-sig"))
    folds = json.loads((folder / "fold_models.json").read_text(encoding="utf-8-sig"))
    if set(folds) != {str(i+1) for i in range(meta["folds"])}:
        raise ValueError("교차검증 회차별 모델이 누락되었습니다.")
    for model in [app, *folds.values()]:
        if len(model["weights"]) != 4 or len(model["curve"]) != 3 or not all(
                math.isfinite(v) for v in [model["intercept"], *model["weights"], *model["curve"]]):
            raise ValueError("모델 파일의 계수를 확인하세요.")
    print(f"검사 통과   데이터 해시 일치 / 앱 모델 1개 / 평가 모델 {len(folds)}개", flush=True)
    return folder


def interpreter(plot=False):
    # 기존 모델 비교 환경과 시각화 환경을 따로 재사용한다.
    prefix = "figures" if plot else "models"
    env = ROOT / "local" / f"{prefix}_{sys.version_info.major}{sys.version_info.minor}"
    python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    spec = ROOT / ("requirements-visualization.txt" if plot else "requirements.txt")
    stamp = env / "installed.txt"
    if python.is_file() and stamp.is_file() and stamp.read_bytes() == spec.read_bytes():
        return python
    # 이미 같은 버전이 설치되어 있으면 오프라인으로도 재실행할 수 있다.
    pins = [line.strip().split("==") for line in spec.read_text(encoding="utf-8-sig").splitlines()
            if line.strip() and not line.lstrip().startswith("#")]
    try:
        if pins and all(len(pin) == 2 and version(pin[0]) == pin[1] for pin in pins):
            return sys.executable
    except PackageNotFoundError:
        pass
    if not plot:
        return prepare_python()
    new_env = not python.is_file()
    if new_env:
        venv.create(env, with_pip=True)
    if new_env or not stamp.is_file() or stamp.read_bytes() != spec.read_bytes():
        print("그래프용 환경을 준비합니다. 처음에는 인터넷 연결이 필요합니다.", flush=True)
        subprocess.run([str(python), "-m", "pip", "install", "--only-binary=:all:",
                        "-r", str(spec)], check=True)
        stamp.write_bytes(spec.read_bytes())
    return python


def main():
    parser = argparse.ArgumentParser(description="복습 기준값과 추천 실패 사례 비교")
    parser.add_argument("--run", help="기본값은 앱이 읽는 실험 폴더명")
    parser.add_argument("--check", action="store_true", help="입력 검사만 실행")
    parser.add_argument("--no-plots", action="store_true", help="그래프 없이 CSV와 요약만 생성")
    args = parser.parse_args()
    folder = inputs(args.run)
    if args.check:
        return
    dest = OUTPUT / folder.name
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUTPUT) as tmp:
        stage = Path(tmp)
        subprocess.run([str(interpreter()), str(SRC / "review_experiment.py"),
                        str(folder), str(stage)], check=True)
        if not args.no_plots:
            subprocess.run([str(interpreter(plot=True)), str(SRC / "plot_review_analysis.py"),
                            str(stage)], check=True)
        dest.mkdir(exist_ok=True)
        for path in stage.iterdir():
            path.replace(dest / path.name)
    print("\n" + (dest / "summary.txt").read_text(encoding="utf-8"))
    print("저장 위치 ", dest)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, csv.Error, subprocess.CalledProcessError) as exc:
        raise SystemExit(f"분석 중단 — {exc}")

