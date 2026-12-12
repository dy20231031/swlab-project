"""복습 추천 방식 비교. 프로젝트 루트에서 py src/compare_models.py 로 실행한다.

--check 옵션은 CSV와 전처리 요약만 확인한다. 학습이나 패키지 설치는 하지 않는다.
"""
import argparse
import csv
import hashlib
import io
import os
from pathlib import Path
import platform
import subprocess
import sys
import venv

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DATA = ROOT / "data" / "observations.csv"
REPORT = ROOT / "results" / "preprocessing_summary.txt"
ENV = ROOT / "local" / f"models_{sys.version_info.major}{sys.version_info.minor}"
PACKAGES = ROOT / "requirements.txt"


def verify_source(path):
    """윈도우와 다른 환경 간의 줄바꿈 차이는 제외하고 같은 입력인지 확인한다."""
    if not path.is_file():
        raise ValueError(f"전처리된 CSV를 찾을 수 없습니다. 파일 위치를 확인하세요. {path}")
    raw = path.read_bytes().replace(b"\r\n", b"\n")
    digest = hashlib.sha256(raw).hexdigest()
    if path == DEFAULT_DATA.resolve() and REPORT.exists():
        stamps = [line.split("=", 1)[1].strip() for line in
                  REPORT.read_text(encoding="utf-8-sig").splitlines()
                  if line.startswith("data_sha256") and "=" in line]
        if stamps and stamps[-1].lower() != digest:
            raise ValueError("CSV와 전처리 요약에 기록된 해시가 다릅니다. 같은 실행에서 나온 두 파일인지 확인하세요.")
        if stamps:
            print("CSV와 전처리 요약의 해시가 일치합니다.")
        else:
            print("요약에 해시가 없어 파일 대조는 생략합니다.")
    else:
        print("별도 CSV를 사용하거나 전처리 요약이 없어 해시 대조는 생략합니다.")
    reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig"), newline=""))
    fields = {"learner", "at", "gap_s", "right", "wrong", "miss"}
    missing = fields.difference(reader.fieldnames or [])
    if missing:
        raise ValueError("누락된 열을 확인하세요. " + ", ".join(sorted(missing)))
    users, total, errors = set(), 0, 0
    for total, row in enumerate(reader, start=1):
        try:
            learner, at, gap, right, wrong, miss = (
                int(row[k]) for k in ("learner", "at", "gap_s", "right", "wrong", "miss")
            )
        except (TypeError, ValueError) as exc:
            raise ValueError(f"CSV의 {total}번째 기록에서 정수 값을 읽을 수 없습니다.") from exc
        if min(learner, at, gap, right, wrong) < 0 or right + wrong < 1 or miss not in (0, 1):
            raise ValueError(f"CSV의 {total}번째 기록에서 값의 범위를 확인하세요.")
        users.add(learner)
        errors += miss
    if len(users) < 5 or errors in (0, total):
        raise ValueError("교차검증에 필요한 학습자 수 또는 정오답 분포를 확인하세요.")
    print(f"입력 확인 완료   학습자 {len(users):,}명 / 기록 {total:,}건 / 오답 {errors:,}건", flush=True)
    return digest


def prepare_python():
    """프로젝트 전용 가상환경에서만 필요한 패키지를 설치한다."""
    if not PACKAGES.is_file():
        raise ValueError(f"프로젝트 루트에 패키지 목록이 필요합니다. {PACKAGES}")
    if sys.version_info[:2] not in [(3, 12), (3, 13)]:
        print("Python 3.12 또는 3.13을 권장합니다.", flush=True)
    python = ENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    stamp = ENV / "installed.txt"
    if not python.exists():
        print("프로젝트 전용 가상환경을 준비합니다.", flush=True)
        venv.create(ENV, with_pip=True)
    if not stamp.is_file() or stamp.read_bytes() != PACKAGES.read_bytes():
        print("패키지를 설치합니다. 처음에는 인터넷 연결이 필요합니다.", flush=True)
        subprocess.run([str(python), "-m", "pip", "install", "--only-binary=:all:",
                        "-r", str(PACKAGES)], check=True)
        stamp.write_bytes(PACKAGES.read_bytes())
    return python


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, default=DEFAULT_DATA, help="다른 전처리 CSV 경로")
    parser.add_argument("--check", action="store_true", help="패키지 설치와 모델 학습 없이 입력만 확인")
    args = parser.parse_args()
    path = args.csv.resolve()
    digest = verify_source(path)
    if args.check:
        return
    print(f"Python {platform.python_version()} / {platform.system()}", flush=True)
    python = prepare_python()
    command = [str(python), str(ROOT / "src" / "train.py"),
               "--csv", str(path), "--expected-sha256", digest]
    raise SystemExit(subprocess.call(command))


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        raise SystemExit(f"패키지 설치에 실패했습니다. 위 오류와 Python 버전을 확인하세요. 종료 코드 {exc.returncode}")
    except (OSError, ValueError, csv.Error) as exc:
        raise SystemExit(f"실행 중단 — {exc}")
