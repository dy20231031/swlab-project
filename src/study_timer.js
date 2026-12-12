import {MS_PER_SECOND, SECONDS_PER_MINUTE} from './config.js';

const TICK_MS = 250;

// 갱신 횟수 대신 실제 경과 시간을 계산한다. 탭이 비활성화돼도 시간이 늘어나지 않는다.
export class StudyTimer {
  constructor(minutes, startedAt = Date.now()) {
    this.startedAt = startedAt;
    this.durationSeconds = minutes * SECONDS_PER_MINUTE;
    this.deadline = startedAt + this.durationSeconds * MS_PER_SECOND;
    this.interval = null;
  }

  elapsed(now = Date.now()) {
    return Math.max(0, Math.floor((now - this.startedAt) / MS_PER_SECOND));
  }

  remaining(now = Date.now()) {
    return Math.max(0, Math.ceil((this.deadline - now) / MS_PER_SECOND));
  }

  // 종료 정각에는 열린 문제의 제출까지 허용하고 다음 문제는 내지 않는다.
  canSubmit(now) {
    return now <= this.deadline;
  }

  canIssue(now) {
    return now < this.deadline;
  }

  start(onTick, onTimeout) {
    this.stop();
    this.interval = setInterval(() => {
      const now = Date.now();
      if (this.canSubmit(now)) {
        onTick(this.remaining(now));
      } else {
        this.stop();
        onTimeout();
      }
    }, TICK_MS);
  }

  stop() {
    clearInterval(this.interval);
    this.interval = null;
  }
}
