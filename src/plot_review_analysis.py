"""복습 실험의 CSV를 읽고 그래프 세 개를 PNG로 저장한다.

프로젝트 루트에서 py src/analyze_reviews.py 실행 시 자동 호출된다.
기존 결과만 그리려면 python src/plot_review_analysis.py 결과폴더 로 실행한다.
"""
import argparse
import csv
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager


def configure():
    fonts = {f.name for f in font_manager.fontManager.ttflist}
    for family in ("Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans CJK KR",
                   "Noto Sans KR", "NanumGothic", "Noto Sans CJK JP"):
        if family in fonts:
            break
    else:
        raise ValueError("맑은 고딕이나 Noto Sans KR 글꼴이 필요합니다.")
    plt.rcParams.update({
        "font.family": family, "font.size": 11, "axes.titlesize": 14,
        "axes.titlepad": 13, "axes.labelpad": 7, "axes.unicode_minus": False,
        "axes.spines.top": False, "axes.spines.right": False,
        "axes.axisbelow": True, "legend.frameon": False,
    })


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def save(fig, path):
    fig.savefig(path, dpi=200, facecolor="white")
    plt.close(fig)


def mean_interval(folder):
    rows = read_csv(folder / "thresholds.csv")
    labels = [r["threshold_pct"] + "%" for r in rows]
    means = [float(r["mean_days"]) for r in rows]
    fig, ax = plt.subplots(figsize=(7.0, 4.2), layout="constrained")
    bars = ax.bar(labels, means, width=0.52, color="#4474A1")
    ax.bar_label(bars, fmt="%.2f", padding=4)
    ax.set(title="오답 확률 기준에 따른 평균 복습 간격",
           xlabel="오답 확률 기준", ylabel="평균 복습 간격 (일)", ylim=(0, max(means)*1.2))
    ax.grid(axis="y", color="0.9")
    save(fig, folder / "review_gap_by_threshold.png")


def daily_reviews(folder, info):
    rows = read_csv(folder / "daily_load.csv")
    fig, ax = plt.subplots(figsize=(8.0, 4.6), layout="constrained")
    styles = [("#28649D", "o", "-"), ("#C1591C", "s", "--"), ("#277A61", "^", "-.")]
    for pct, (color, marker, line) in zip(info["thresholds_pct"], styles, strict=True):
        series = sorted((int(r["day"]), float(r["reviews_per_100"])) for r in rows
                        if int(r["threshold_pct"]) == pct)
        days, counts = zip(*series)
        ax.plot(days, counts, label=f"{pct}%", color=color, linestyle=line, linewidth=1.6,
                marker=marker, markersize=4.4, markerfacecolor="white", markeredgewidth=1.2)
    ax.set(title=f"오답 확률 기준별 일일 복습량 ({info['simulation_days']}일 모의실험)",
           xlabel="경과 일수 (일)", ylabel=f"카드 {info['normalized_cards']}장당 복습 횟수 (회)",
           ylim=(0, 100), xlim=(0.5, info["simulation_days"]+0.5))
    ax.set_xticks([1, 5, 10, 14, 20, 25, 28, 30])
    ax.grid(axis="y", color="0.9")
    ax.legend(ncol=3, loc="lower center", columnspacing=2.2)
    save(fig, folder / "daily_review_load.png")


def precision_difference(folder):
    # 동일한 학습자를 재표집해 구한 두 방식의 정밀도 차이와 95% 구간
    rows = read_csv(folder / "ranking_errors.csv")
    diff = [float(r["difference_pp"]) for r in rows]
    left = [d - float(r["lower_pp"]) for r, d in zip(rows, diff)]
    right = [float(r["upper_pp"]) - d for r, d in zip(rows, diff)]
    fig, ax = plt.subplots(figsize=(7.4, 3.8), layout="constrained")
    ax.axvline(0, color="0.4", linewidth=1, linestyle="--")
    ax.errorbar(diff, range(len(rows)), xerr=[left, right], fmt="o", color="#28649D",
                capsize=5, markersize=6, linewidth=1.6)
    ax.set_yticks(range(len(rows)), [f"상위 {r['top_pct']}%" for r in rows])
    ax.set_ylim(len(rows)-0.5, -0.5)
    ax.set(title="추천 비율별 정밀도 차이와 95% 부트스트랩 구간",
           xlabel="로지스틱 회귀 정밀도 - 과거 오답률 방식 정밀도 (%p)")
    ax.grid(axis="x", color="0.9")
    ax.margins(x=0.10)
    save(fig, folder / "precision_difference.png")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="복습 실험 그래프 저장")
    parser.add_argument("folder", type=Path, help="분석 결과 CSV가 있는 폴더")
    folder = parser.parse_args().folder
    info = json.loads((folder / "analysis_info.json").read_text(encoding="utf-8-sig"))
    configure()
    mean_interval(folder)
    daily_reviews(folder, info)
    precision_difference(folder)
    print("[4/4] 복습 간격, 일일 복습량, 정밀도 차이 그래프 저장 완료")
