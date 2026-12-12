"""Recall Me | 영어 단어 복습 기록 전처리

실행: py src/preprocess_review_data.py
선택: py src/preprocess_review_data.py --example 188
원본을 직접 받았을 때: py src/preprocess_review_data.py --source "원본 CSV 경로"

원자료: Settles & Meeder, https://doi.org/10.7910/DVN/N8XJME
이용 조건: CC BY-NC 4.0 https://creativecommons.org/licenses/by-nc/4.0/
변경 내용: 영어 복습 기록 선별, 식별자와 시각 변환, 과거 정오답과 이번 결과 분리.
공개 표본: https://github.com/VKwongData/Duolingo/blob/main/learning_traces.13m.csv
"""

import argparse
import csv
import hashlib
import io
from collections import Counter
from pathlib import Path
from urllib.request import urlopen

URL = "https://raw.githubusercontent.com/VKwongData/Duolingo/main/learning_traces.13m.csv"
ROOT = Path(__file__).resolve().parent
# src에서 실행해도 프로젝트 루트의 data와 results 폴더를 사용한다.
if ROOT.name.lower() == "src":
    ROOT = ROOT.parent
CSV_FILE = ROOT / "data" / "observations.csv"
REPORT = ROOT / "results" / "preprocessing_summary.txt"
COLUMNS = ["block", "learner", "at", "gap_s", "right", "wrong", "miss"]
REQUIRED = {"learning_language", "history_seen", "session_seen", "user_id",
            "timestamp", "lexeme_id", "delta", "history_correct", "session_correct"}


def read_source(path):
    if path is not None:
        print("선택한 원본 파일을 읽습니다.")
        return path.read_bytes()
    print("Duolingo 공개 표본을 내려받습니다.", flush=True)
    with urlopen(URL, timeout=90) as response:
        return response.read()


def prepare(raw, example):
    reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""))
    missing = REQUIRED.difference(reader.fieldnames or [])
    if missing:
        raise ValueError("공개 원본 CSV의 필수 열이 없습니다. " + ", ".join(sorted(missing)))

    learners = {}  # 원래 사용자 ID는 결과 파일에 저장하지 않는다.
    seen = set()
    rows = []
    total = english = once = 0
    detail = []

    for total, row in enumerate(reader, start=1):
        # 1. 영어를 배우는 기록만 선택한다.
        if row["learning_language"] != "en":
            continue
        english += 1

        # 2. 같은 회차에 여러 번 답한 경우에는 첫 답을 알 수 없어 제외한다.
        if int(row["session_seen"]) != 1:
            continue
        once += 1

        # 3. 이전 풀이 기록이 있어야 과거 정답률을 계산할 수 있다.
        previous = int(row["history_seen"])
        if previous == 0:
            continue

        # 4. 과거 입력과 이번 결과를 분리한다. miss는 예측 대상이다.
        right = int(row["history_correct"])
        wrong = previous - right
        correct_now = int(row["session_correct"])
        miss = 1 - correct_now
        gap = int(row["delta"])  # 마지막 학습 이후 경과한 초
        timestamp = int(row["timestamp"])
        if min(gap, right, wrong, timestamp) < 0 or miss not in (0, 1):
            raise ValueError(f"원본 {total}번째 행의 횟수 또는 시간 값이 잘못되었습니다.")

        # 5. 같은 사람이 같은 시각에 같은 단어를 푼 행이 중복되면 중단한다.
        if not row["user_id"] or not row["lexeme_id"]:
            raise ValueError(f"원본 {total}번째 행의 학습자 또는 단어 ID가 비어 있습니다.")
        learner = learners.setdefault(row["user_id"], len(learners))
        key = (learner, timestamp, row["lexeme_id"])
        if key in seen:
            raise ValueError(f"원본 {total}번째 행에서 중복 기록을 발견했습니다.")
        seen.add(key)

        # 시간순 비교를 위한 구간 번호로, 모델의 입력 변수에서는 제외한다.
        block = 0 if total <= 64000 else 1 if total <= 80000 else 2
        rows.append([block, learner, timestamp, gap, right, wrong, miss])
        if len(rows) == example:
            detail = [
                f"원본 {total:,}번째 행 → 결과 {example:,}번째 행 (제목 행 제외)",
                f"이전 풀이 {previous}회 - 이전 정답 {right}회 = 이전 오답 {wrong}회",
                f"이번 오답 표시 miss = 1 - {correct_now} = {miss} (정답 0, 오답 1)",
                f"이전 학습 이후 경과 시간 {gap:,}초",
            ]

    if not rows:
        raise ValueError("선별 조건을 만족하는 기록이 없습니다.")
    if not 1 <= example <= len(rows):
        raise ValueError(f"--example 값은 1부터 {len(rows)}까지 지정할 수 있습니다.")

    # 6. 절대 시각 대신 첫 관측부터 지난 시간을 기록한다. 행 순서는 유지한다.
    start = min(r[2] for r in rows)
    for r in rows:
        r[2] -= start

    filters = [
        f"전체 표본 {total:,}건",
        f"영어 학습 {english:,}건 (다른 언어 {total - english:,}건 제외)",
        f"이번 회차에 한 번 등장 {once:,}건 (그 외 {english - once:,}건 제외)",
        f"이전 학습 이력 있음 {len(rows):,}건 (첫 학습 {once - len(rows):,}건 제외)",
    ]
    return rows, filters, detail


def summarize(rows):
    groups = Counter((r[1], r[2]) for r in rows)
    users = {learner for learner, at in groups}
    errors = sum(r[6] for r in rows)
    n = len(rows)
    # 순위 비교용 조건은 전체 CSV의 선별 조건과 별개다.
    eligible = [key for key, count in groups.items() if count >= 10]
    rank_users = {learner for learner, at in eligible}
    return [
        f"학습자 {len(users):,}명 / 복습 기록 {n:,}건",
        f"정답 {n - errors:,}건 / 오답 {errors:,}건 / 오답률 {errors / n:.2%}",
        f"추천 순위 비교 대상 (후보 10개 이상) {len(rank_users):,}명 / {len(eligible):,}개 묶음",
        "중복 및 값 범위 검사 통과",
    ]


def write_csv(rows):
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(COLUMNS)
    writer.writerows(rows)
    content = buf.getvalue()
    CSV_FILE.parent.mkdir(parents=True, exist_ok=True)
    if CSV_FILE.exists():
        if CSV_FILE.read_text(encoding="utf-8-sig") != content:
            raise ValueError(f"기존 파일과 내용이 달라 저장을 중단했습니다. 새 폴더에서 실행하세요. {CSV_FILE}")
    else:
        with CSV_FILE.open("x", newline="", encoding="utf-8") as file:
            file.write(content)
    # 모델 평가에 같은 데이터를 사용했는지 확인하기 위한 해시다.
    data = CSV_FILE.read_bytes().replace(b"\r\n", b"\n")
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser(description="영어 복습 기록 전처리")
    parser.add_argument("--source", type=Path, help="직접 받은 공개 원본 CSV 경로")
    parser.add_argument("--example", type=int, default=1, help="살펴볼 결과 행 번호 (기본 1)")
    args = parser.parse_args()
    raw = read_source(args.source)
    rows, filters, detail = prepare(raw, args.example)
    stats = summarize(rows)
    digest = write_csv(rows)

    lines = ["Recall Me | 영어 단어 복습 기록 전처리 결과", "", *filters, "", *stats, "", *detail,
             "", "data_sha256 = " + digest]
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines[:-2]))
    print("\n모델 학습 및 평가용 파일 ", CSV_FILE)
    print("검토용 요약 파일 ", REPORT)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, csv.Error) as exc:
        raise SystemExit(f"전처리 중단 — {exc}")
