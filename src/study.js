import {MIN_WORDS_FOR_ADJUSTMENT, MS_PER_SECOND} from './config.js';
import {planSession, missProbability} from './review_planner.js';
import {key} from './wordbook.js';
import {missedWords} from './study_report.js';
import {StudyTimer} from './study_timer.js';
import {StudyView} from './study_view.js';

export function startStudy(options) {
  new StudySession(options).start();
}

// 세션마다 학습 상태를 따로 둔다. 단어장에 쓰는 작업은 앱이 전달한 record만 담당한다.
class StudySession {
  constructor({modal, model, minutes, id, icon, esc, dayLabel, getBook, record, done, practice = null}) {
    this.view = new StudyView(modal, icon, esc, dayLabel);
    this.timer = new StudyTimer(minutes);
    this.model = model;
    this.minutes = minutes;
    this.cardId = id;
    this.getBook = getBook;
    this.record = record;
    this.onClose = done;
    this.completed = [];
    this.initialGoal = null;
    this.goal = 1;
    this.practiceOnly = Boolean(practice);
    this.practiceQueue = practice;
    this.practiceAnswers = [];
  }

  get timed() {
    return !this.cardId && !this.practiceQueue;
  }

  start() {
    this.advance();
    this.view.bind((action, value) => this.handleAction(action, value));
    if (this.timed && this.phase !== 'summary') {
      this.timer.start(seconds => this.view.updateClock(seconds), () => this.expire());
    }
  }

  leave() {
    this.timer.stop();
    this.view.unbind();
    this.onClose();
  }

  // 진행률 표시와 추천 계산이 모두 완료된 초 단위를 사용한다. 결과 확인 시간도 포함한다.
  plan(now) {
    const plan = planSession(this.model, this.getBook().cards, {
      minutes: this.minutes,
      startedAt: now - this.timer.elapsed(now) * MS_PER_SECOND,
      now,
      completedIds: this.completed.map(event => event.cardId)
    });
    this.initialGoal ??= plan.total;
    this.goal = this.completed.length < MIN_WORDS_FOR_ADJUSTMENT ? this.initialGoal : plan.total;
    return plan;
  }

  progress() {
    if (this.cardId) return null;
    if (this.practiceQueue) {
      return {practice: true, count: this.practiceAnswers.length, goal: this.practiceQueue.length};
    }
    return {
      count: this.completed.length, goal: this.goal, initialGoal: this.initialGoal,
      elapsed: this.timer.elapsed(), remaining: this.timer.remaining()
    };
  }

  advance() {
    const now = Date.now();
    if (this.timed && !this.timer.canIssue(now)) return this.expire();
    let risk = null;
    if (this.practiceQueue) {
      // 과거 기록은 그대로 두고, 오답 연습에서는 수정한 단어와 뜻을 사용한다.
      const missed = this.practiceQueue[this.practiceAnswers.length];
      if (!missed) return this.finishPractice();
      const card = this.getBook().cards.find(item => item.id === missed.cardId);
      if (!card) throw Error('연습할 단어를 찾을 수 없어요.');
      this.current = {...missed, word: card.word, meaning: card.meaning};
    } else {
      const item = this.cardId ? {id: this.cardId} : this.plan(now).queue[0];
      if (!item) return this.summary('남은 시간에 맞는 학습을 마쳤어요.');
      this.current = this.getBook().cards.find(card => card.id === item.id);
      if (!this.current) throw Error('선택한 단어를 찾을 수 없어요.');
      risk = this.cardId ? this.manualRisk(now) : item.p;
    }
    this.issuedAt = now;
    this.usedHint = false;
    this.phase = !this.practiceQueue && !this.current.dueDate ? 'learn' : 'quiz';
    this.view.question(this.current, this.progress(), {
      learn: this.phase === 'learn', manual: Boolean(this.cardId), risk, now
    });
  }

  manualRisk(now) {
    const card = this.current;
    if (!card.dueDate) return null;
    const gapSeconds = Math.max(0, (now - card.lastReviewedAt) / MS_PER_SECOND);
    return missProbability(this.model, gapSeconds, card.right, card.wrong);
  }

  isOtherWordWithSameMeaning(answer) {
    const typed = key(answer);
    if (!typed || typed === key(this.current.word)) return false;
    const match = this.getBook().cards.find(card => key(card.word) === typed);
    return Boolean(match && key(match.meaning) === key(this.current.meaning));
  }

  submit(answer = '') {
    if (!['learn', 'quiz'].includes(this.phase)) return;
    const now = Date.now();
    if (this.timed && !this.timer.canSubmit(now)) return this.expire();

    // 뜻만 보고 같은 뜻의 다른 등록어를 썼다면 채점하지 않고 같은 문제를 유지한다.
    if (this.phase === 'quiz' && this.isOtherWordWithSameMeaning(answer)) {
      this.usedHint = true;
      return this.view.retryWithInitial(this.current.word);
    }

    const event = this.practiceQueue ? this.gradePractice(answer, now) : this.saveAnswer(answer, now);
    this.phase = 'result';
    const hasNextQuestion = this.practiceQueue
      ? this.practiceAnswers.length < this.practiceQueue.length
      : this.timed && this.plan(now).extra > 0;
    this.view.result(event, this.progress(), hasNextQuestion);
  }

  // 오답 연습은 메모리에서만 채점한다. 실제 복습일과 첫 응답은 유지한다.
  gradePractice(answer, now) {
    const event = {
      ...this.current, answer, firstCorrect: key(this.current.word) === key(answer),
      usedHint: this.usedHint, durationMs: now - this.issuedAt
    };
    this.practiceAnswers.push(event);
    return event;
  }

  saveAnswer(answer, now) {
    this.record(this.current.id, {
      kind: this.phase, answer, usedHint: this.usedHint, startedAt: this.issuedAt
    }, now);
    const event = this.getBook().events.at(-1);
    this.completed.push(event);
    return event;
  }

  summary(message) {
    this.timer.stop();
    // 오답 연습에서 돌아오면 처음 요약한 시각과 안내를 다시 보여 준다.
    if (message !== undefined) {
      const seconds = Math.min(this.timer.durationSeconds, this.timer.elapsed());
      this.summaryInfo = {message, seconds, initialGoal: this.initialGoal, goal: this.goal};
    }
    this.phase = 'summary';
    this.view.summary(this.completed, this.summaryInfo);
  }

  finishPractice() {
    this.phase = 'drillDone';
    this.view.practiceResult(this.practiceAnswers, this.practiceOnly);
  }

  expire() {
    this.summary(this.phase === 'result' ? '방금 마친 단어까지 저장했어요.' :
      '시간이 끝났어요. 미완료 단어는 기록하지 않았어요.');
  }

  stop() {
    if (this.practiceQueue && !this.practiceOnly) {
      this.practiceQueue = null;
      return this.summary();
    }
    if (this.phase === 'summary' || !this.completed.length || this.cardId) return this.leave();
    this.summary('지금까지 마친 단어를 저장했어요.');
  }

  handleAction(action, value) {
    switch (action) {
      case 'close': return this.leave();
      case 'games': this.leave(); location.hash = 'games'; return;
      case 'stop': case 'back': return this.stop();
      case 'submit': case 'learn': case 'skip': return this.submit(value);
      case 'hint':
        this.usedHint = true;
        return this.view.showHint(this.current.word);
      case 'next': return this.advance();
      case 'summary': return this.summary('완료한 단어를 저장했어요.');
      case 'retry':
        this.practiceQueue = missedWords(this.completed);
        this.practiceAnswers = [];
        return this.advance();
      case 'drillDone': return this.finishPractice();
    }
  }
}
