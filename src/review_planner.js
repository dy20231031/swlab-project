import {
  INITIAL_SECONDS_PER_WORD, MIN_WORDS_FOR_ADJUSTMENT, MAX_REVIEW_DAYS,
  REVIEW_THRESHOLD, SECONDS_PER_DAY, SECONDS_PER_MINUTE, MS_PER_SECOND
} from './config.js';

// Memory Fit | 한 사용자의 복습 목록과 다음 복습일을 계산한다.
// 날짜는 사용자 기기의 현지 날짜, 학습 시각은 Unix 밀리초로 다룬다.
export const MODEL_RUN = '20261213_035730_259912';
const features = ['log1p(gap_s/60)', 'log1p(right)', 'log1p(wrong)', 'right/(right+wrong)'];

function checkModel(model) {
  if (!Number.isFinite(model?.intercept) || !Array.isArray(model.weights) ||
      model.weights.length !== features.length || !model.weights.every(Number.isFinite)) {
    throw new Error('model.json의 절편과 계수 4개를 확인하세요.');
  }
}

// 페이지의 위치와 무관하게 이 모듈을 기준으로 실험 결과를 찾는다.
export async function loadModel() {
  const base = new URL('../results/model_comparison/' + MODEL_RUN + '/', import.meta.url);
  async function read(name) {
    const response = await fetch(new URL(name, base), {cache: 'no-store'});
    if (!response.ok) throw new Error(name + '을 읽을 수 없습니다. HTTP ' + response.status);
    return response.json();
  }
  const [model, info] = await Promise.all([read('model.json'), read('run_info.json')]);
  checkModel(model);
  if (JSON.stringify(info.features) !== JSON.stringify(features)) {
    throw new Error('학습 시 사용한 특성과 추천 함수의 입력 순서가 다릅니다.');
  }
  return model;
}

function isValidCount(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

// Python recall_models.py와 동일한 순서. gapSeconds는 한 문제의 풀이 시간이 아니다.
export function missProbability(model, gapSeconds, right, wrong) {
  if (!isValidCount(right) || !isValidCount(wrong) || !Number.isFinite(gapSeconds) || gapSeconds < 0) {
    throw new Error('학습 이력의 경과 시간과 정답 및 오답 횟수를 확인하세요.');
  }
  if (right + wrong === 0) return null;
  checkModel(model);
  const x = [Math.log1p(gapSeconds / SECONDS_PER_MINUTE), Math.log1p(right),
             Math.log1p(wrong), right / (right + wrong)];
  // 가중합은 로그 오즈다. 시그모이드를 적용해 오답 확률로 바꾼다.
  const logOdds = x.reduce((sum, value, i) => sum + value * model.weights[i], model.intercept);
  return 1 / (1 + Math.exp(-logOdds));
}

// 횟수는 이번 첫 응답을 반영한 누적값. 반올림하기 전에 기준과 비교한다.
export function nextReview(model, {right, wrong, result}, threshold = REVIEW_THRESHOLD) {
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) {
    throw new Error('확률 기준은 0과 1 사이의 수여야 합니다.');
  }
  if (['new', 'hint', 'wrong'].includes(result)) return {days: 1, reason: result};
  if (result !== 'correct' || !isValidCount(right) || right < 1) throw new Error('정답 기록을 확인하세요.');
  // 기준에 처음 도달한 날을 찾고, 기간 안에 도달하지 않으면 상한을 적용한다.
  for (let days = 1; days <= MAX_REVIEW_DAYS; days++) {
    if (missProbability(model, days * SECONDS_PER_DAY, right, wrong) >= threshold) {
      return {days, reason: 'threshold'};
    }
  }
  return {days: MAX_REVIEW_DAYS, reason: 'limit'};
}

// available은 이미 마친 단어와 남은 후보를 합한 수다.
export function sessionGoal(minutes, completed, elapsedSeconds, available) {
  if (!Number.isFinite(minutes) || minutes < 0 || !Number.isFinite(elapsedSeconds) ||
      elapsedSeconds < 0 || !isValidCount(completed) || !isValidCount(available) || available < completed) {
    throw new Error('시간 또는 단어 수를 확인하세요.');
  }
  const remaining = Math.max(0, minutes * SECONDS_PER_MINUTE - elapsedSeconds);
  // 첫 몇 문제는 한 번의 긴 멈춤에도 평균이 크게 바뀌므로 기본 속도로 시작한다.
  const hasPace = completed >= MIN_WORDS_FOR_ADJUSTMENT && elapsedSeconds > 0;
  const seconds = hasPace ? elapsedSeconds / completed : INITIAL_SECONDS_PER_WORD;
  // 평균을 먼저 구하면 반올림 오차로 500 / (100 / 3)이 15보다 작아진다.
  const capacity = hasPace ? (remaining * completed) / elapsedSeconds : remaining / seconds;
  const extra = Math.min(available - completed, Math.floor(capacity));
  return {total: completed + extra, extra, remaining, seconds};
}

// 입력 순서가 같은 점수의 우선순위다. 첫 복습은 별도의 확률을 가정하지 않는다.
export function rankCards(model, cards) {
  const scored = [], first = [], fresh = [];
  for (const card of cards) {
    if (card.isNew) {
      fresh.push({...card, p: null});
    } else if (card.due) {
      const risk = missProbability(model, card.gapSeconds, card.right, card.wrong);
      (risk === null ? first : scored).push({...card, p: risk});
    }
  }
  scored.sort((a, b) => b.p - a.p);
  return [...scored, ...first, ...fresh];
}

// 현지 달력 날짜 기준으로 더해야 자정이나 일광 절약 시간 전환에도 복습일이 맞는다.
export function localDate(ms = Date.now(), offset = 0) {
  const date = new Date(ms);
  if (!Number.isFinite(ms) || !Number.isFinite(date.getTime())) throw new Error('학습 시각을 확인하세요.');
  date.setDate(date.getDate() + offset);
  const two = n => String(n).padStart(2, '0');
  return [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-');
}

// 새 카드는 {id, word, meaning}으로 시작한다. 학습할 때마다 반환된 card를 저장한다.
// 새 단어 학습은 {kind:'learn'}, 복습은 {kind:'quiz', firstCorrect, usedHint}를 전달한다.
export function finishCard(model, card, attempt, now = Date.now(), threshold = REVIEW_THRESHOLD) {
  let right = card.right ?? 0, wrong = card.wrong ?? 0;
  if (!isValidCount(right) || !isValidCount(wrong)) throw new Error('누적 횟수를 확인하세요.');
  let result;
  if (attempt.kind === 'learn' && card.lastReviewedAt == null && right + wrong === 0) {
    result = 'new';
  } else if (attempt.kind === 'quiz' && Number.isFinite(card.lastReviewedAt) &&
             now >= card.lastReviewedAt && typeof attempt.firstCorrect === 'boolean' &&
             typeof attempt.usedHint === 'boolean') {
    // 채점은 첫 응답으로 한 번만 한다. 힌트를 썼으면 정답이어도 내일 다시 본다.
    if (attempt.firstCorrect) right++;
    else wrong++;
    result = attempt.usedHint ? 'hint' : attempt.firstCorrect ? 'correct' : 'wrong';
  } else {
    throw new Error('단어 상태와 제출한 풀이 기록을 확인하세요.');
  }
  const schedule = nextReview(model, {right, wrong, result}, threshold);
  const updated = {...card, right, wrong, lastReviewedAt: now, dueDate: localDate(now, schedule.days)};
  return {card: updated, schedule};
}

// 세션 시작 시각과 현재 시각을 직접 넣으면 가상 시계로도 검증할 수 있다.
// cards에는 단어장 전체, completedIds에는 이번 세션에서 이미 학습한 ID 목록을 전달한다.
export function planSession(model, cards, {minutes, startedAt, now = Date.now(), completedIds = []}) {
  const today = localDate(now);
  if (!Number.isFinite(startedAt) || startedAt > now) throw new Error('학습 시작 시각을 확인하세요.');
  const done = new Set(completedIds), seen = new Set(), candidates = [];
  for (const card of cards) {
    const {id, lastReviewedAt, dueDate, right = 0, wrong = 0} = card;
    if (id == null || seen.has(id)) throw new Error('단어마다 고유한 ID가 필요합니다.');
    seen.add(id);
    if (done.has(id)) continue;
    if (lastReviewedAt == null && dueDate == null && right === 0 && wrong === 0) {
      candidates.push({id, isNew: true});
      continue;
    }
    if (!Number.isFinite(lastReviewedAt) || lastReviewedAt > now || typeof dueDate !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || localDate(new Date(dueDate + 'T12:00:00').getTime()) !== dueDate) {
      throw new Error('마지막 학습 시각과 다음 복습일을 확인하세요.');
    }
    if (dueDate <= today) {
      candidates.push({id, due: true, gapSeconds: (now - lastReviewedAt) / MS_PER_SECOND, right, wrong});
    }
  }
  for (const id of done) if (!seen.has(id)) throw new Error('완료한 단어를 단어장에서 찾을 수 없습니다.');
  const goal = sessionGoal(minutes, done.size, (now - startedAt) / MS_PER_SECOND, done.size + candidates.length);
  const ranked = rankCards(model, candidates);
  const queue = ranked.slice(0, goal.extra).map(c => ({
    id: c.id, p: c.p, kind: c.isNew ? 'new' : c.p === null ? 'first' : 'review'
  }));
  return {...goal, queue};
}
