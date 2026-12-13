import {MS_PER_DAY, MS_PER_SECOND} from './config.js';

// 학습 직후 요약과 기록 화면이 같은 채점 기준을 사용한다.
export function summarize(events) {
  const quizzes = events.filter(e => e.kind === 'quiz');
  const count = quizzes.length;
  const correct = quizzes.filter(e => e.firstCorrect).length;
  const hints = quizzes.filter(e => e.usedHint).length;
  const ms = quizzes.reduce((sum,e) => sum + e.durationMs, 0);
  const wrong = quizzes.filter(e => !e.firstCorrect);
  return {
    learned: events.length - count, count, correct, hints, wrong,
    rate: count ? 100 * correct / count : null,
    average: count ? ms / count / MS_PER_SECOND : null
  };
}

// 같은 단어를 여러 번 틀렸다면 마지막 오답 기록 한 건만 남긴다.
export function missedWords(events) {
  const unique = new Map();
  for (const e of summarize(events).wrong.reverse()) {
    if (!unique.has(e.cardId)) unique.set(e.cardId, e);
  }
  return [...unique.values()];
}

export function secondsLabel(seconds) {
  if (seconds === null) return '—';
  if (seconds > 0 && seconds < 0.1) return '0.1초 미만';
  return seconds.toLocaleString('ko-KR',{maximumFractionDigits:1}) + '초';
}
function rateLabel(rate) {
  return rate === null ? '—' : rate.toLocaleString('ko-KR',{maximumFractionDigits:1}) + '%';
}

// 기기의 현지 날짜로 묶는다. 일광 절약 시간 전환일에도 하루는 한 칸이다.
function dayNumber(ms) {
  const d = new Date(ms);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / MS_PER_DAY;
}
function shortDate(n) {
  const d = new Date(n * MS_PER_DAY);
  return (d.getUTCMonth()+1) + '/' + d.getUTCDate();
}
function fullDate(n) {
  const d = new Date(n * MS_PER_DAY);
  return d.getUTCFullYear() + '.' + String(d.getUTCMonth()+1).padStart(2,'0') + '.' +
    String(d.getUTCDate()).padStart(2,'0');
}

export function historyData(events, period, now = Date.now()) {
  const end = dayNumber(now);
  const first = events.reduce((a,e) => Math.min(a, dayNumber(e.at)), end);
  const start = period ? end - period + 1 : first;
  const span = end - start + 1;
  // 30일은 5일씩, 긴 기간은 최대 일곱 구간으로 표시한다.
  const width = Math.ceil(span / 7);
  const bins = [];
  for (let i = start; i <= end; i += width) {
    const last = Math.min(end, i + width - 1);
    bins.push({start:i, end:last, label:shortDate(i),
      title:i === last ? fullDate(i) : fullDate(i)+' ~ '+fullDate(last),
      events:[], learn:0, quiz:0});
  }
  const included = [];
  for (const e of events) {
    const day = dayNumber(e.at);
    if (day < start || day > end) continue;
    const bin = bins[Math.floor((day-start)/width)];
    bin.events.push(e);
    bin[e.kind]++;
    included.push(e);
  }
  return {bins, width, events:included, start:fullDate(start), end:fullDate(end)};
}

function metric(title,value) {
  return '<div><span>'+title+'</span><b>'+value+'</b></div>';
}
export function metrics(events) {
  const s = summarize(events);
  return '<div class="metricStrip">'+metric('첫 학습', s.learned+'개')+
    metric('복습 정답률', rateLabel(s.rate))+metric('평균 풀이',secondsLabel(s.average))+
    metric('힌트 사용',s.hints+'회')+'</div>';
}

function bars(data, selected) {
  const max = Math.max(1,...data.bins.map(b => b.events.length));
  const bars = data.bins.map((b,i) => {
    const name = b.title+'   첫 학습 '+b.learn+'회, 복습 '+b.quiz+'회';
    return '<button type="button" class="bar" data-action="bin" data-id="'+i+'" '+
      'aria-pressed="'+(i===selected)+'" aria-label="'+name+'" title="'+name+'">'+
      '<span class="plot"><b>'+b.events.length+'</b>'+
      '<i class="barReview" style="height:'+82*b.quiz/max+'%"></i>'+
      '<i class="barLearn" style="height:'+82*b.learn/max+'%"></i></span>'+
      '<span>'+b.label+'</span></button>';
  }).join('');
  const caption = data.width === 1 ? '일별 학습 횟수' : '기간별 학습 횟수';
  const legend = data.width === 1 ? '날짜를' : '구간의 시작일을';
  return '<section class="reportCard graph"><div class="row between"><h3>'+caption+'</h3>'+
    '<div class="keys"><span>첫 학습</span><span>복습</span></div></div>'+
    '<div class="bars">'+bars+'</div><p class="sub">'+legend+' 선택하면 아래 목록에서 해당 기록만 볼 수 있어요.</p></section>';
}

export function overviewHTML(data,period,selected,icon) {
  const s = summarize(data.events);
  const dates = data.start===data.end ? data.start : data.start+' ~ '+data.end;
  const controls = [[7,'최근 7일'],[30,'최근 30일'],[0,'전체']].map(([n,title]) =>
    '<button data-action="period" data-id="'+n+'" aria-pressed="'+(period===n)+'">'+title+'</button>').join('');
  const ring = '<div class="rateRing" style="--rate:'+(s.rate ?? 0)+'%;--track:'+
    (s.count ? '#ffd2bd' : '#e7eeee')+'"><div><b>'+rateLabel(s.rate)+'</b><small>복습 정답률</small></div></div>';
  const note = s.count ? '첫 답을 채점해요. 힌트를 보고 맞힌 답도 정답에 포함해요.' :
    '첫 학습은 채점하지 않아요. 퀴즈를 풀면 정답률이 표시돼요.';
  const retry = missedWords(data.events).length;
  return '<div class="row between reportHeading"><div><h1>학습 기록</h1><p class="sub">'+dates+'</p></div>'+
    '<div class="seg" role="group" aria-label="분석 기간">'+controls+'</div></div>'+
    '<div class="reportGrid"><section class="reportCard scores">'+
    '<div class="row between"><h3>복습 결과</h3><span class="pill hit">퀴즈 '+s.count+'회</span></div>'+
    '<div class="scoreBody">'+ring+'<div class="scoresText">'+
    metric('정답',s.correct+'회')+metric('오답',s.wrong.length+'회')+
    metric('힌트 사용',s.hints+'회')+metric('평균 풀이',secondsLabel(s.average))+
    '</div></div><p class="sub">'+note+'</p></section>'+bars(data,selected)+'</div>'+
    (retry ? '<div class="retryBanner"><div><b>이 기간에 틀린 단어 '+retry+'개</b>'+
      '<p class="sub">중복은 한 번만 연습해요. 복습일과 점수는 그대로 유지돼요.</p></div>'+
      '<button class="primary" data-action="practice">오답 연습 '+icon('arrow')+'</button></div>' : '');
}
