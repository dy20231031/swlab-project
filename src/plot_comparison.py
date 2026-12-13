"""저장된 실험 집계표를 PNG와 PDF로 그린다. 실행은 visualize_results.py에서 시작한다."""
import argparse
import math
import os
from pathlib import Path
import tempfile

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.backends.backend_pdf import PdfPages
from matplotlib.patches import Rectangle
from matplotlib.colors import to_rgb

from visualize_results import choose_run, read_results, OUTPUT, METHODS, PERIODS

NAVY, INK, MUTED = "#112F4B", "#263F55", "#466078"
TEAL, LIGHT, LINE = "#007269", "#E7F5F2", "#D7E1EA"
BLUE, RUST = "#3D668C", "#99411D"
RATIOS = (10, 20, 30)


def korean_fonts():
    """맑은 고딕, Apple SD 산돌고딕, Noto 등 설치된 한글 글꼴을 찾는다."""
    windows = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    if (windows / "malgun.ttf").is_file():
        return [str(windows / "malgun.ttf"), str(windows / "malgunbd.ttf")
                if (windows / "malgunbd.ttf").is_file() else str(windows / "malgun.ttf")]
    families = {x.name for x in font_manager.fontManager.ttflist}
    for name in ("Malgun Gothic", "Apple SD Gothic Neo", "Noto Sans CJK KR",
                 "Noto Sans KR", "NanumGothic", "Noto Sans CJK JP", "Noto Sans CJK TC", "Arial Unicode MS"):
        if name in families:
            return [font_manager.findfont(font_manager.FontProperties(family=[name], weight=w))
                    for w in ("normal", "bold")]
    raise ValueError("맑은 고딕 또는 Noto Sans KR 글꼴을 설치한 뒤 다시 실행하세요.")


FONTS = korean_fonts()


def text(ax, x, y, label, size=14, color=INK, bold=False, align="left"):
    font = font_manager.FontProperties(fname=FONTS[int(bold)], size=size)
    ax.text(x, y, str(label), ha=align, va="center", fontproperties=font, color=color, zorder=6)


def rect(ax, x, y, w, h, color):
    ax.add_patch(Rectangle((x, y), w, h, color=color, linewidth=0))


def rule(ax, x1, y1, x2, y2, color=LINE, width=1, dashed=False):
    ax.plot([x1, x2], [y1, y2], color=color, lw=width,
            linestyle=(0, (4, 4)) if dashed else "-", zorder=2)


def mix(left, right, t):
    t = min(1, max(0, t))
    return [(1-t)*a + t*b for a, b in zip(to_rgb(left), to_rgb(right))]


def page(topic, title, subtitle):
    # 16:9 비율의 공통 좌표계. PNG는 1920 x 1080으로 저장한다.
    fig = plt.figure(figsize=(40/3, 7.5), dpi=144, facecolor="white")
    ax = fig.add_axes([0, 0, 1, 1], xlim=(0,1200), ylim=(675,0))
    ax.axis("off")
    text(ax, 56, 42, "Memory Fit", 16, NAVY, True)
    rule(ax, 191, 32, 191, 54)
    text(ax, 210, 43, topic, 12, TEAL, True)
    text(ax, 1144, 43, "학습자 단위 5겹 교차검증", 11.5, MUTED, False, "right")
    text(ax, 55, 93, title, 26, NAVY, True)
    text(ax, 57, 137, subtitle, 14, MUTED)
    rule(ax, 56, 169, 1144, 169, NAVY, 1.45)
    return fig, ax


def note(ax, line1, line2):
    rect(ax, 56, 564, 1088, 78, "#EEF5F7")
    rect(ax, 56, 564, 5, 78, TEAL)
    text(ax, 79, 587, line1, 14.2, NAVY, True)
    text(ax, 79, 617, line2, 12.2, MUTED)


def ranking(meta, ranks, errors, groups):
    """공통 눈금의 점 그래프로 세 추천 비율에서 각 방식의 적중률을 비교한다."""
    n = int(ranks[10, "logit"]["groups"])
    fig, ax = page("추천 비율 비교", "추천한 단어 중 실제로 틀린 비율",
                   f"학습자 {meta['rank_users']:,}명의 복습 묶음 {n:,}개를 비교했다. 추천 수가 같을 때 비율이 높을수록 오답을 더 많이 찾았다.")
    values = [v["hit_pct"] for v in ranks.values()]
    lo = max(0, 2*math.floor((min(values)-0.25)/2))
    hi = min(100, 2*math.ceil((max(values)+0.25)/2))
    ticks = list(range(lo, hi+1, 2)) if hi-lo <= 8 else [lo+(hi-lo)*i/3 for i in range(4)]
    rect(ax, 56, 245, 1088, 48, LIGHT)
    for j, method in enumerate(METHODS):
        text(ax, 68, 269+j*52, meta["method_names"][method], 14,
             TEAL if j == 0 else INK, j == 0)
    text(ax, 68, 208, "추천 방식", 12, MUTED, True)
    for c, pct in enumerate(RATIOS):
        start = 250+307*c
        width = 179
        scale = lambda v: start+width*(v-lo)/(hi-lo)
        if c > 0:
            rule(ax, start-33, 191, start-33, 531)
        text(ax, start, 205, f"상위 {pct}%", 15, NAVY, True)
        count = ranks[pct,"logit"]["selected"]
        text(ax, start+264, 206, f"{count:,.0f}건 추천", 12, MUTED, False, "right")
        for v in ticks:
            x = scale(v)
            rule(ax, x, 236, x, 497, "#D4E0E7", .75, True)
            label = f"{v:.1f}".rstrip("0").rstrip(".")
            text(ax, x, 520, label+"%", 10, MUTED, False, "center")
        for j, method in enumerate(METHODS):
            y = 269+j*52
            v = ranks[pct,method]["hit_pct"]
            color = TEAL if j==0 else BLUE if j<4 else "#8195A9"
            rule(ax, start, y, start+width, y, "#D7E1E8", 1.0)
            ax.scatter([scale(v)], [y], s=128 if j==0 else 80, color=color,
                       edgecolor="white", linewidth=1.0, zorder=5)
            text(ax, start+267, y, f"{v:.3f}%", 13.1, TEAL if j==0 else INK, j==0, "right")
    diff=[ranks[p,"logit"]["hits"]-ranks[p,"history"]["hits"] for p in RATIOS]
    note(ax, "로지스틱 회귀와 과거 오답률 방식의 오답 발견 수 차이    " +
         "      ".join(f"{p}%에서 {v:+,.0f}건" for p,v in zip(RATIOS,diff)),
         f"같은 사람이 같은 시각에 푼 단어가 {meta['min_group']}개 이상일 때만 비교했다. 묶음마다 추천 개수는 소수점 아래를 버렸다.")
    return fig


def hits(meta, ranks, errors, groups):
    """횟수 비교 막대는 0에서 시작한다. 무작위 방법만 여러 시행의 평균이다."""
    data = {m: ranks[30,m] for m in METHODS}
    best = data["logit"]
    total = int(best["selected"])
    fig, ax = page("실제 오답 발견 수", "상위 30%를 고르면 오답을 얼마나 찾을까?",
                   f"방식마다 {total:,}건을 추천했다. 각 막대는 추천 목록에 포함된 실제 오답 수를 나타낸다.")
    text(ax, 60, 205, "추천 방식", 12, MUTED, True)
    text(ax, 257, 205, "실제 오답 수", 12, MUTED, True)
    text(ax, 1011, 205, "발견 건수", 12, MUTED, True, "right")
    text(ax, 1140, 205, "오답 비율", 12, MUTED, True, "right")
    top = max(1,max(x["hits"] for x in data.values()))
    for j, method in enumerate(sorted(data,key=lambda m:-data[m]["hits"])):
        row = data[method]
        y = 256+j*61
        focus = method == "logit"
        color = TEAL if focus else INK
        text(ax, 61,y,meta["method_names"][method],15,color,focus)
        rect(ax, 257,y-12,613,24,"#EDF2F6")
        rect(ax, 257,y-12,613*row["hits"]/top,24,
             TEAL if focus else "#ACBAC8" if method=="random" else "#6386A5")
        label = f"{row['hits']:,.2f}건" if method=="random" else f"{row['hits']:,.0f}건"
        text(ax, 1011,y,label,14.3,color,True,"right")
        text(ax, 1140,y,f"{row['hit_pct']:.3f}%",14.3,color,focus,"right")
    diff = best["hits"]-data["random"]["hits"]
    pp = best["hit_pct"]-data["random"]["hit_pct"]
    rate = f"상대 차이 {diff/data['random']['hits']:+.2%}" if data["random"]["hits"] else ""
    note(ax, f"로지스틱 회귀의 오답 발견 수는 무작위 평균 대비 {diff:+,.2f}건    |    {rate}",
         f"추천 목록의 오답 비율 차이는 {pp:+.2f}%p다. 무작위 선택은 단어를 중복 없이 뽑는 과정을 {meta['random_trials']:,}회 반복한 평균이다.")
    return fig


def fold_difference(meta, ranks, errors, groups):
    """회차별로 같은 수를 골랐을 때 실제 오답 수의 차이를 부호와 색으로 표시한다."""
    fig, ax = page("교차검증 회차별 비교", "로지스틱 회귀와 과거 오답률 방식의 차이",
                   "로지스틱 회귀가 찾은 오답 수에서 과거 오답률 방식이 찾은 수를 뺐다. 양수이면 로지스틱 회귀가 더 많이 찾았다.")
    cols = [275+143*j for j in range(6)]
    text(ax, 62,213,"추천 비율",13,MUTED,True)
    for x,label in zip(cols,["1회","2회","3회","4회","5회","합계"]):
        text(ax,x,213,label,14,MUTED,True,"center")
    dist = [[groups[p,i]["logit"]-groups[p,i]["history"] for i in range(1,6)] for p in RATIOS]
    largest=max(1,max(abs(x) for row in dist for x in row))
    for j,row in enumerate(dist):
        y=285+j*94
        text(ax,62,y,f"상위 {RATIOS[j]}%",15,INK,True)
        for ix,(x,v) in enumerate(zip(cols,row+[sum(row)])):
            background = mix("#F4F7F9", "#A3DFD4" if v>=0 else "#FAC4A6",abs(v)/largest)
            fg=TEAL if v>0 else RUST if v<0 else INK
            rect(ax,x-67,y-41,134,82,NAVY if ix==5 else background)
            text(ax,x,y, f"{v:+d}건" if v else "0건",17,"white" if ix==5 else fg,True,"center")
    ahead = [sum(v>0 for v in row) for row in dist]
    note(ax,"다섯 회차 중 로지스틱 회귀가 앞선 횟수     " +
         "      ".join(f"상위 {p}%에서 {a}회" for p,a in zip(RATIOS,ahead)),
         f"학습자 {meta['users']:,}명을 다섯 집단으로 나눴다. 각 회차에서 학습과 평가에 중복된 학습자는 0명이었다.")
    return fig


def mse_by_period(meta, ranks, errors, groups):
    """전체 평균에는 각 구간의 실제 관측 수를 반영한다."""
    total = errors["1-14","logit"]["rows"]
    fig, ax = page("오답 확률 예측", "복습 간격별 오답 확률 예측 오차",
                   f"1~14일 뒤에 다시 푼 {total:,}건을 비교했다. 평균제곱오차(MSE)가 작을수록 예측이 정확하다.")
    text(ax,62,210,"복습 간격",12.8,MUTED,True)
    text(ax,363,210,"평가 기록",12.8,MUTED,True,"right")
    cols = [528,767,1006]
    for m,x in zip(METHODS,cols):
        text(ax,x,210,meta["method_names"][m],14,MUTED,True,"center")
    labels = ("1일 이상 3일 미만", "3일 이상 7일 미만", "7일 이상 14일 이하", "1~14일 전체")
    for j,(period,label) in enumerate(zip(PERIODS,labels)):
        y=263+71*j
        if j==3:
            rule(ax,56,y-35.5,1144,y-35.5,NAVY)
        text(ax,62,y,label,14.5,NAVY,j==3)
        text(ax,363,y,f"{errors[period,'logit']['rows']:,}건",14,INK,j==3,"right")
        vals = [errors[period,m]["mse"] for m in METHODS[:3]]
        for x,v in zip(cols,vals):
            best=v==min(vals)
            rect(ax,x-114,y-28,228,56,TEAL if best and j==3 else LIGHT if best else "#F0F4F8")
            text(ax,x,y,f"{v:.6f}",16,"white" if best and j==3 else TEAL if best else INK,best,"center")
    ref=errors["1-14","history"]["mse"]
    model=errors["1-14","logit"]["mse"]
    comparison = f"    |    과거 오답률 방식 대비 {(model-ref)/ref:+.2%}" if ref else ""
    note(ax,f"로지스틱 회귀의 전체 평균제곱오차는 {model:.6f}"+comparison,
         "초록색은 각 행에서 가장 작은 오차를 표시한다. 전체 평균은 각 구간의 기록 수를 반영해 계산했다.")
    return fig


def predicted_vs_actual(meta, ranks, errors, groups):
    """기간 전체의 평균 예측 확률과 실제 오답률을 같은 눈금에 표시한다."""
    values={m:errors["1-14",m]["mean_predicted"]*100 for m in METHODS[:3]}
    obs=errors["1-14","logit"]["actual_rate"]*100
    fig,ax=page("예측값과 관측값", "평균 예측 확률은 실제 오답률과 얼마나 가까울까?",
                f"마지막 학습 후 1~14일이 지난 기록의 실제 오답률은 {obs:.2f}%다. 색이 있는 점은 각 방식의 평균 예측값이다.")
    high=max(obs,max(values.values()))
    # 오른쪽 끝에 여백을 두고 5등분한다.
    hi=max(5,(int(high/5)+1)*5)
    scale=lambda v:248+607*v/hi
    text(ax,60,224,"추천 방식",12.5,MUTED,True)
    text(ax,989,224,"평균 예측값",12.5,MUTED,True,"right")
    text(ax,1141,224,"실제와 차이",12.5,MUTED,True,"right")
    for i in range(6):
        tick=hi*i/5
        x=scale(tick)
        rule(ax,x,249,x,482,"#D8E1E7",.85,True)
        text(ax,x,508,f"{tick:.0f}%",11,MUTED,False,"center")
    xo=scale(obs)
    text(ax, min(xo,819),222, f"실제 {obs:.2f}%",13.4,NAVY,True,"center")
    rule(ax,xo,242,xo,481,NAVY,1.5,True)
    for j,m in enumerate(METHODS[:3]):
        y=282+j*83
        v=values[m]
        focus=m=="logit"
        color=TEAL if focus else BLUE
        text(ax,60,y,meta["method_names"][m],14.8,TEAL if focus else INK,focus)
        rule(ax,248,y,855,y)
        rule(ax,xo,y,scale(v),y,color,3)
        ax.scatter([xo],[y],s=65,color="white",edgecolor=NAVY,lw=1.5,zorder=4)
        ax.scatter([scale(v)],[y],s=118,color=color,edgecolor="white",lw=1,zorder=5)
        text(ax,989,y,f"{v:.2f}%",15,color,True,"right")
        text(ax,1141,y,f"{v-obs:+.2f}%p",15,TEAL if focus else INK,focus,"right")
    nearest=min(values,key=lambda m:abs(values[m]-obs))
    note(ax,f"평균 예측값이 실제 오답률에 가장 가까운 방식은 {meta['method_names'][nearest]}다.    |    차이 {values[nearest]-obs:+.2f}%p",
         "평균이 가까워도 개별 단어의 예측에는 오차가 있을 수 있다. 추천 일정이 장기 기억을 개선하는지는 따로 확인해야 한다.")
    return fig


CHARTS = {
    "ranking_precision": ranking,
    "ranking_hits": hits,
    "fold_comparison": fold_difference,
    "probability_mse": mse_by_period,
    "predicted_vs_actual": predicted_vs_actual,
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run")
    folder = choose_run(parser.parse_args().run)
    data = read_results(folder)
    # 실행별로 구분하고, 모든 그림이 완성된 후에만 출력 폴더로 복사한다.
    dest = OUTPUT / folder.name
    dest.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        stage = Path(tmp)
        with PdfPages(stage / "model_comparison.pdf",
                      metadata={"Title":"Memory Fit | 복습 추천 성능 비교"}) as pdf:
            for name,draw in CHARTS.items():
                fig = draw(*data)
                fig.savefig(stage / (name+".png"),dpi=144,facecolor="white")
                pdf.savefig(fig,facecolor="white")
                plt.close(fig)
                print("완료 ",name+".png",flush=True)
        for file in stage.iterdir():
            file.replace(dest/file.name)
    print("그래프 5장과 PDF 저장 완료",dest)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError) as exc:
        raise SystemExit(f"그래프 생성 중단 — {exc}")
