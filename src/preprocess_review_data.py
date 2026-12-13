"""Memory Fit | 영어 단어 복습 기록 전처리

실행: py src/preprocess_review_data.py
선택: py src/preprocess_review_data.py --example 188
원본을 직접 받았을 때: py src/preprocess_review_data.py --source "원본 CSV 경로"

원자료: Settles & Meeder, https://doi.org/10.7910/DVN/N8XJME
이용 조건: CC BY-NC 4.0 https://creativecommons.org/licenses/by-nc/4.0/
변경 내용: 영어 복습 기록 선별, 식별자와 시각 변환, 과거 정오답과 이번 결과 분리.
공개 표본: https://github.com/VKwongData/Duolingo/blob/main/learning_traces.13m.csv
"""

import argparse
from bisect import bisect_left
from typing import NamedTuple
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
# 원본 행 번호의 구간 경계다. 기존 CSV 형식을 보존하고 모델 입력에서는 제외한다.
BLOCK_END_ROWS = (64_000, 80_000)
MIN_RANK_CANDIDATES = 10
DOWNLOAD_TIMEOUT_SECONDS = 90
REQUIRED = {"learning_language", "history_seen", "session_seen", "user_id",
            "timestamp", "lexeme_id", "delta", "history_correct", "session_correct"}


def read_source(path):
    if path is not None:
        print("선택한 원본 파일을 읽습니다.")
        return path.read_bytes()
    print("Duolingo 공개 표본을 내려받습니다.", flush=True)
    with urlopen(URL, timeout=DOWNLOAD_TIMEOUT_SECONDS) as response:
        return response.read()


class Observation(NamedTuple):
    block: int
    learner: int
    at: int
    gap_s: int
    right: int
    wrong: int
    miss: int


COLUMNS = list(Observation._fields)


def parse_observation(row, row_number, previous, learners, seen):
    """과거 기록만 입력으로 남기고 이번 오답 여부는 예측 대상으로 분리한다."""
    right = int(row["history_correct"])
    wrong = previous - right
    miss = 1 - int(row["session_correct"])
    gap = int(row["delta"])
    timestamp = int(row["timestamp"])
    if min(gap, right, wrong, timestamp) < 0 or miss not in (0, 1):
        raise ValueError(f"원본 {row_number}번째 행의 횟수 또는 시간 값이 잘못되었습니다.")
    if not row["user_id"] or not row["lexeme_id"]:
        raise ValueError(f"원본 {row_number}번째 행의 학습자 또는 단어 ID가 비어 있습니다.")

    # 학습자 ID는 정수로 바꾸고 단어 ID는 중복 확인에만 쓴다.
    learner = learners.setdefault(row["user_id"], len(learners))
    key = (learner, timestamp, row["lexeme_id"])
    if key in seen:
        raise ValueError(f"원본 {row_number}번째 행에서 중복 기록을 발견했습니다.")
    seen.add(key)
    block = bisect_left(BLOCK_END_ROWS, row_number)
    return Observation(block, learner, timestamp, gap, right, wrong, miss)


def describe_example(row, row_number, example):
    return [
        f"원본 {row_number:,}번째 행 → 결과 {example:,}번째 행 (제목 행 제외)",
        f"이전 풀이 {row.right + row.wrong}회 - 이전 정답 {row.right}회 = 이전 오답 {row.wrong}회",
        f"이번 오답 표시 miss = 1 - {1 - row.miss} = {row.miss} (정답 0, 오답 1)",
        f"이전 학습 이후 경과 시간 {row.gap_s:,}초",
    ]


def filter_summary(total, english, once, kept):
    return [
        f"전체 표본 {total:,}건",
        f"영어 학습 {english:,}건 (다른 언어 {total - english:,}건 제외)",
        f"이번 회차에 한 번 등장 {once:,}건 (그 외 {english - once:,}건 제외)",
        f"이전 학습 이력 있음 {kept:,}건 (첫 학습 {once - kept:,}건 제외)",
    ]


def prepare(raw, example):
    reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""))
    missing = REQUIRED.difference(reader.fieldnames or [])
    if missing:
        raise ValueError("공개 원본 CSV의 필수 열이 없습니다. " + ", ".join(sorted(missing)))

    learners, seen, rows = {}, set(), []
    detail = []
    total = english = once = 0
    for total, row in enumerate(reader, start=1):
        if row["learning_language"] != "en":
            continue
        english += 1
        # 같은 회차에 여러 번 풀면 첫 응답을 알 수 없다.
        if int(row["session_seen"]) != 1:
            continue
        once += 1
        previous = int(row["history_seen"])
        if previous == 0:
            continue
        observation = parse_observation(row, total, previous, learners, seen)
        rows.append(observation)
        if len(rows) == example:
            detail = describe_example(observation, total, example)

    if not rows:
        raise ValueError("선별 조건을 만족하는 기록이 없습니다.")
    if not 1 <= example <= len(rows):
        raise ValueError(f"--example 값은 1부터 {len(rows)}까지 지정할 수 있습니다.")

    # 동점 처리에 쓰이는 입력 순서는 유지하고 절대 시각만 상대 시각으로 바꾼다.
    start = min(row.at for row in rows)
    relative = [row._replace(at=row.at - start) for row in rows]
    return relative, filter_summary(total, english, once, len(rows)), detail


def summarize(rows):
    groups = Counter((row.learner, row.at) for row in rows)
    users = {row.learner for row in rows}
    errors = sum(row.miss for row in rows)
    n = len(rows)
    # 순위 비교용 조건은 전체 CSV의 선별 조건과 별개다.
    eligible = [key for key, count in groups.items() if count >= MIN_RANK_CANDIDATES]
    rank_users = {learner for learner, at in eligible}
    return [
        f"학습자 {len(users):,}명 / 복습 기록 {n:,}건",
        f"정답 {n - errors:,}건 / 오답 {errors:,}건 / 오답률 {errors / n:.2%}",
        f"추천 순위 비교 대상 (후보 {MIN_RANK_CANDIDATES}개 이상) {len(rank_users):,}명 / {len(eligible):,}개 묶음",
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

    lines = ["Memory Fit | 영어 단어 복습 기록 전처리 결과", "", *filters, "", *stats, "", *detail,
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
