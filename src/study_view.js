import {
  REVIEW_THRESHOLD, MAX_REVIEW_DAYS, INITIAL_SECONDS_PER_WORD, MIN_WORDS_FOR_ADJUSTMENT,
  MAX_WORD_LENGTH, MS_PER_SECOND, SECONDS_PER_MINUTE, SECONDS_PER_DAY
} from './config.js';
import {summarize, metrics, secondsLabel} from './study_report.js';

const WARNING_SECONDS = 30;
const SECONDS_PER_HOUR = 60 * SECONDS_PER_MINUTE;
const thresholdLabel = `${REVIEW_THRESHOLD * 100}%`;
const scheduleText = {
  new: '처음 익힌 단어는 다음 날 다시 봐요.',
  wrong: '틀린 단어는 다음 날 다시 풀어요.',
  hint: '힌트를 사용한 단어는 다음 날 혼자 다시 풀어요.',
  threshold: `예상 오답 확률이 처음으로 ${thresholdLabel} 이상이 되는 날이에요.`,
  limit: `${MAX_REVIEW_DAYS}일 동안 예상 오답 확률이 ${thresholdLabel} 미만이어서 ${MAX_REVIEW_DAYS}일 뒤에 다시 봐요.`
};

function button(action, label, style = '') {
  return `<button type="button" data-study="${action}" class="${style}">${label}</button>`;
}

function clock(seconds) {
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  return minutes + ':' + String(seconds % SECONDS_PER_MINUTE).padStart(2, '0');
}

function since(seconds) {
  if (seconds < SECONDS_PER_MINUTE) return '방금';
  if (seconds < SECONDS_PER_HOUR) return Math.floor(seconds / SECONDS_PER_MINUTE) + '분 전에';
  if (seconds < SECONDS_PER_DAY) return Math.floor(seconds / SECONDS_PER_HOUR) + '시간 전에';
  return Math.floor(seconds / SECONDS_PER_DAY) + '일 전에';
}

// 정답을 제출하기 전에는 과거 입력이나 철자를 추천 설명에 노출하지 않는다.
function explain(card, {manual, risk, now}) {
  if (!card.dueDate) {
    return ['새 단어', manual ? '직접 고른 단어예요. 뜻을 익히면 내일 다시 만나요.' :
      '지금 풀 복습 문제가 없어 새 단어를 골랐어요. 첫 복습은 내일이에요.'];
  }
  const when = since((now - card.lastReviewedAt) / MS_PER_SECOND);
  if (risk === null) return ['첫 복습', when + ' 익힌 단어예요. 첫 답을 받은 뒤부터 오답 확률을 계산해요.'];
  const history = `${when} 학습했고 지금까지 ${card.right}번 맞히고 ${card.wrong}번 틀렸어요.`;
  const source = manual ? '직접 고른 단어예요.' : '남은 복습 단어 중 오답 확률이 가장 높아요.';
  return ['예상 오답 확률 ' + (risk * 100).toFixed(1) + '%', history + ' ' + source];
}

function progressHtml(progress) {
  if (!progress) return '';
  const {practice, count, goal, initialGoal, elapsed} = progress;
  let text;
  if (practice) {
    text = '연습 결과는 정답률과 복습일에 반영되지 않아요.';
  } else if (count < MIN_WORDS_FOR_ADJUSTMENT) {
    text = `한 단어에 ${INITIAL_SECONDS_PER_WORD}초로 시작해요. ${MIN_WORDS_FOR_ADJUSTMENT}개를 마치면 속도에 맞춰 조정해요.`;
  } else {
    text = goal === initialGoal ? '처음 목표 유지' : `목표 ${initialGoal}개 → ${goal}개`;
    if (elapsed > 0) text += ' / 결과 확인 포함 한 단어에 ' + secondsLabel(elapsed / count);
  }
  return `<div class="studyProgress"><div class="row between"><b>${count} / ${goal}개 완료</b>
    <span>남은 단어 ${Math.max(0, goal - count)}개</span></div>
    <progress aria-label="학습 진행률" value="${count}" max="${Math.max(1, goal)}"></progress>
    <p class="sub">${text}</p></div>`;
}

export class StudyView {
  constructor(modal, icon, escapeHTML, dayLabel) {
    this.modal = modal;
    this.icon = icon;
    this.escapeHTML = escapeHTML;
    this.dayLabel = dayLabel;
  }

  bind(onAction) {
    const dispatch = (action, value) => {
      try {
        onAction(action, value);
      } catch (error) {
        const alert = this.modal.querySelector('#dialogError');
        if (!alert) throw error;
        alert.textContent = error.message;
        alert.hidden = false;
      }
    };
    this.modal.onclick = event => {
      const target = event.target.closest('[data-study]');
      if (target) dispatch(target.dataset.study);
    };
    this.modal.onsubmit = event => {
      event.preventDefault();
      const answer = this.modal.querySelector('#answer')?.value;
      if (answer?.trim()) dispatch('submit', answer);
    };
    this.modal.oncancel = event => {
      event.preventDefault();
      dispatch('stop');
    };
  }

  unbind() {
    this.modal.onclick = this.modal.onsubmit = this.modal.oncancel = null;
    this.modal.classList.remove('studyWindow');
  }

  retryWithInitial(word) {
    const message = this.modal.querySelector('#retryClue');
    const input = this.modal.querySelector('#answer');
    message.textContent = `뜻은 맞아요! ‘${word[0]}’로 시작하는 단어를 다시 입력해 보세요.`;
    input.value = '';
    input.focus();
  }

  showHint(word) {
    const hint = this.modal.querySelector('[data-study=hint]');
    hint.textContent = word.slice(0, 1) + '… (' + word.length + '자)';
    hint.disabled = true;
    this.modal.querySelector('#answer').focus();
  }

  updateClock(seconds) {
    const timer = this.modal.querySelector('#timer');
    if (!timer) return;
    timer.textContent = clock(seconds);
    timer.parentElement.classList.toggle('ending', seconds <= WARNING_SECONDS);
  }

  draw(title, html, {remaining, finished = false} = {}) {
    const modal = this.modal;
    const exit = finished ? '' : button('stop', '마치기', 'plain small');
    const timer = remaining == null ? '' : `<span class="countdown">${this.icon('clock')}
      <b id="timer" aria-label="남은 시간">${clock(remaining)}</b></span>`;
    modal.classList.add('studyWindow');
    modal.innerHTML = `<div class="modalHead row between"><h2 id="modalTitle">${title}</h2>
      <div class="row">${timer}${exit}</div></div><div class="dialogBody">
      <div id="dialogError" class="error" hidden role="alert"></div>${html}</div>`;
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
    const target = modal.querySelector('[autofocus]') || modal.querySelector('.primary');
    target?.focus({preventScroll: true});
  }

  wordHtml(card) {
    return `<div class="featureWord"><strong lang="en">${this.escapeHTML(card.word)}</strong>${this.escapeHTML(card.meaning)}</div>`;
  }

  question(card, progress, options) {
    let reason = '';
    if (!progress?.practice) {
      const [heading, copy] = explain(card, options);
      reason = `<div class="recommendation">${this.icon('bulb')}<div><b>${heading}</b><p>${copy}</p></div></div>`;
    }
    const prompt = options.learn
      ? this.wordHtml(card) + button('learn', '익혔어요 ' + this.icon('check'), 'primary wide')
      : `<div class="featureWord"><strong>${this.escapeHTML(card.meaning)}</strong><span id="retryClue" role="status" aria-live="polite">영어로 입력해 보세요.</span></div>
        <form id="quiz"><input id="answer" aria-label="영어 답" aria-describedby="retryClue" placeholder="영어 단어" required autofocus lang="en" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="${MAX_WORD_LENGTH}">
        <div class="row between quizOptions">${button('hint', this.icon('bulb') + '힌트', 'plain small')}${button('skip', '모르겠어요', 'plain small')}</div>
        <button class="primary wide">정답 확인</button></form>`;
    const title = progress?.practice ? '오답 연습' : options.learn ? '새 단어 익히기' : '단어 복습';
    this.draw(title, progressHtml(progress) + reason + prompt, {remaining: progress?.remaining});
  }

  result(event, progress, hasNextQuestion) {
    const learn = event.kind === 'learn';
    const title = learn ? '단어를 익혔어요' : event.firstCorrect ? '정답이에요!' : '정답을 확인해 보세요';
    const answer = learn ? '' : `<div class="answerLine ${event.firstCorrect ? '' : 'wrongAnswer'}">
      <div>내 답　<b>${this.escapeHTML(event.answer || '무응답')}</b>${event.usedHint ? ' (힌트)' : ''}</div>
      <span>${secondsLabel(event.durationMs / MS_PER_SECOND)}</span></div>`;
    const due = progress?.practice ? '' : `<div class="notice"><b>다음 복습　${this.dayLabel(event.dueDate)}</b><br>${scheduleText[event.reason]}</div>`;
    let action = ['summary', '학습 결과 보기'];
    if (!progress) action = ['close', '확인'];
    else if (hasNextQuestion) action = ['next', '다음 단어 ' + this.icon('arrow')];
    else if (progress.practice) action = ['drillDone', '연습 결과 보기'];
    const html = progressHtml(progress) + this.wordHtml(event) + answer + due + button(...action, 'primary wide topGap');
    this.draw(title, html, {remaining: progress?.remaining});
  }

  reviewList(items, withSchedule) {
    return '<ul class="events resultsList">' + items.map(event => {
      const missed = event.kind === 'quiz' && !event.firstCorrect;
      const result = event.kind === 'learn' ? '첫 학습' : missed ? '오답' : '정답';
      const type = missed ? 'miss' : event.kind === 'learn' ? 'learn' : 'hit';
      const answer = missed ? `<p class="missedAnswer">내 답　${this.escapeHTML(event.answer || '무응답')}</p>` : '';
      const date = withSchedule ? `<p>${this.dayLabel(event.dueDate)} 복습</p>` : '';
      return `<li><div><strong lang="en">${this.escapeHTML(event.word)}</strong><p>${this.escapeHTML(event.meaning)}</p>${answer}</div>
        <div><span class="pill ${type}">${result}</span>${event.usedHint ? ' <small>힌트</small>' : ''}${date}</div></li>`;
    }).join('') + '</ul>';
  }

  summary(completed, {message, seconds, initialGoal, goal}) {
    const stats = summarize(completed);
    const others = completed.filter(event => event.kind === 'learn' || event.firstCorrect);
    const left = Math.max(0, goal - completed.length);
    const header = `<div class="finishTitle"><span>공부 시간 ${clock(seconds)} / 처음 목표 ${initialGoal}개</span>
      <strong>${completed.length}개 완료</strong><p>${message}${left ? ' 마지막 목표에서 ' + left + '개 남았어요.' : ''}</p></div>`;
    const note = stats.count
      ? `퀴즈 ${stats.count}회 중 정답 ${stats.correct}회, 오답 ${stats.wrong.length}회예요. 힌트를 사용한 첫 답도 포함해요.`
      : '새 단어를 익힌 기록은 복습 정답률과 평균 풀이 시간에서 제외해요.';
    const detail = completed.length ? metrics(completed) + `<p class="sub metricNote">${note}</p>` : '';
    const misses = stats.wrong.length ? `<h3>틀린 단어 ${stats.wrong.length}개</h3>` + this.reviewList(stats.wrong, true) +
      button('retry', '오답만 다시 풀기 ' + this.icon('arrow'), 'ink wide') +
      '<p class="sub metricNote">연습해도 이번 성적과 다음 복습일은 그대로예요.</p>' : '';
    const dates = others.length ? `<h3>${misses ? '다른 단어의 복습일' : '다음 복습'}</h3>` + this.reviewList(others, true) : '';
    const games = completed.length ? button('games', this.icon('game') + '오늘의 단어로 미니게임', 'wide topGap') : '';
    this.draw('학습 요약', header + detail + misses + games + dates +
      button('close', '확인', 'primary wide topGap'), {finished: true});
  }

  practiceResult(answers, practiceOnly) {
    const stats = summarize(answers);
    const missed = stats.wrong.length ? '<h3>다시 확인할 단어</h3>' + this.reviewList(stats.wrong, false) : '';
    const header = `<div class="finishTitle"><span>연습한 단어 ${answers.length}개</span>
      <strong>${stats.correct}개 정답</strong><p>기존 학습 기록과 복습일을 유지했어요.</p></div>`;
    const back = practiceOnly ? button('close', '확인', 'primary wide topGap') :
      button('back', '학습 요약으로', 'primary wide topGap');
    this.draw('오답 연습 결과', header + missed + back, {finished: true});
  }
}
