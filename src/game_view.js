import {CATCH_TIME_SECONDS} from './game_rules.js';
import {MAX_WORD_LENGTH, MS_PER_SECOND} from './config.js';
import {landscape, star, ghost, pixelHeart, ice} from './game_art.js';

const SHORT_VIEWPORT_PX = 520;
const BOSS_SPRITE = 3;
const MONSTER_VARIANTS = 3;
const STILL_POSITION = 0.4;

export function gameMenu(todayCount, icon) {
  return `<div class="arcTitle"><div><h1>복습 미니게임</h1>
    <p>게임 점수는 정답률과 다음 복습일에 영향을 주지 않아요.</p></div>
    <div class="seg" role="group" aria-label="출제 범위">
      <button data-pool="today" ${todayCount ? '' : 'disabled'}>오늘 학습 ${todayCount}</button>
      <button data-pool="rank">맞춤 추천</button>
      <button data-pool="random">무작위</button>
    </div></div>
    <div class="arcGrid">
    <article><div class="arcPicture catch">${landscape('catch',false,true)}</div>
      <div class="arcInfo"><div><h2>Word Catch</h2><span>단어 고르기</span></div>
      <p>${CATCH_TIME_SECONDS}초 안에 뜻에 맞는 별을 잡으세요.<br> 마지막에는 한 단어의 철자를 직접 써 봐요.</p>
      <button class="primary wide" data-play="catch">단어 잡기 시작 ${icon('arrow')}</button></div></article>
    <article><div class="arcPicture defense">${landscape('defense',true,true)}</div>
      <div class="arcInfo"><div><h2>Word Defense</h2><span>철자 쓰기</span></div>
      <p>몬스터가 성에 닿기 전에 영어 단어를 입력하세요.<br> 시간 정지와 힌트를 활용해 보스까지 도전해요.</p>
      <button class="ink wide" data-play="defense">방어 시작 ${icon('arrow')}</button></div></article>
    </div><div class="arcNote" aria-live="polite"></div>`;
}

export function deckDescription(mode, pool, deck, hasExamples) {
  if (!deck.length) {
    return `<div><strong>먼저 단어를 담아 주세요</strong><p>예시 단어를 담거나 직접 추가하면 게임을 시작할 수 있어요.</p></div><a href="#book">내 단어장 열기</a>`;
  }
  const focus = deck.filter(card => card.focus).length;
  const origin = mode === 'today' ? '오늘 공부한 ' : '내 단어장 ';
  const note = hasExamples ? ' 단어 잡기 보기에는 예시 단어도 나올 수 있어요.' : '';
  let method = '시작할 때마다 무작위로 골라요.';
  if (mode !== 'random') {
    method = focus ? `오답이나 힌트 기록이 있는 ${focus}개를 우선 포함했어요. ` : '';
    if (deck.some(card => card.risk !== null)) {
      method += '같은 조건이면 예상 오답 확률이 높은 단어를 골라요.';
    } else {
      method += mode === 'today' ? '최근에 공부한 단어를 우선해요.' : '풀이 이력이 쌓이면 예상 오답 확률도 반영해요.';
    }
  }
  return `<div><strong>${origin}${pool.length}개 중 ${deck.length}개로 한 판</strong>
    <p>${method}${note}</p></div><a href="#book">내 단어장</a>`;
}

function control(id, text, style = '') {
  return `<button type="button" data-arc="${id}" class="${style}">${text}</button>`;
}

function spellingForm(defense, freezes, hints) {
  const tools = defense ? control('freeze', ice + '시간 정지 ' + freezes) + control('hint', '힌트 ' + hints) : '';
  return `<form class="arcForm" autocomplete="off">
    <div class="arcMsg" role="status"></div><div class="arcInput">
    <input aria-label="영어 단어" autocomplete="off" autocapitalize="none" spellcheck="false" autocorrect="off" lang="en" maxlength="${MAX_WORD_LENGTH}" enterkeyhint="send" placeholder="영어 단어 입력" required>
    <button class="arcGold">확인</button></div>
    <div class="arcTools">${tools}${control('skip', '모르겠어요')}</div></form>`;
}

export class GameView {
  constructor(escapeHTML) {
    this.escapeHTML = escapeHTML;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.box = document.createElement('dialog');
    this.box.className = 'arcGame';
    document.body.append(this.box);
    this.box.showModal();
  }

  find(selector) {
    return this.box.querySelector(selector);
  }

  fit() {
    const height = window.visualViewport?.height ?? innerHeight;
    this.box.style.setProperty('--vh', Math.floor(height) + 'px');
    this.box.style.top = (window.visualViewport?.offsetTop ?? 0) + 'px';
    this.box.classList.toggle('short', height < SHORT_VIEWPORT_PX);
  }

  begin(type, sound) {
    const defense = type === 'defense';
    const name = type === 'practice' ? '오답 연습' : defense ? 'Word Defense' : 'Word Catch';
    this.box.dataset.mode = type;
    this.box.setAttribute('aria-label', name);
    this.box.innerHTML = `<div class="arcHud"><b>${name}</b><span class="arcScore"></span>
      ${control('sound', sound ? '소리 켬' : '소리 끔')}${control('pause', '일시 정지')}</div>
      <section class="arcStage ${defense ? 'defense' : 'catch'}">
        ${landscape('play', defense)}<div class="arcBoard"></div>
      </section><div class="arcOverlay" hidden></div>`;
    this.box.scrollTop = 0;
    this.fit();
  }

  stats({practice, defense, lives, streak, points}) {
    const hearts = defense ? `<span aria-label="체력 ${lives}칸" class="arcHearts">${pixelHeart.repeat(lives)}</span>` : '';
    const combo = streak >= 2 ? `<i>${streak}연속</i>` : '';
    this.find('.arcScore').innerHTML = practice ? '점수 미반영' : hearts + combo + '★ ' + points + '점';
  }

  stars(prompt, choices) {
    const buttons = choices.map((card, index) => control('pick' + index, star +
      `<strong lang="en">${this.escapeHTML(card.word)}</strong><small>${index + 1}</small>`, 'starChoice'));
    const keys = choices.map((_, index) => index + 1).join(', ');
    return `<h2>${this.escapeHTML(prompt)}</h2>
      <div class="arcField"><div class="stars">${buttons.join('')}</div></div>
      <p class="arcTip">뜻에 맞는 단어를 누르거나 숫자 ${keys}을 입력하세요.</p>`;
  }

  road(targets, round, boss) {
    const lanes = targets.map(({lane, prompt}) => {
      const sprite = ghost(boss ? BOSS_SPRITE : (round + lane) % MONSTER_VARIANTS);
      const enemy = control('enemy' + lane, `<span>${this.escapeHTML(prompt)}</span>${sprite}`, 'enemy');
      return `<div class="lane" data-lane="${lane}">${enemy}</div>`;
    });
    return `<div class="arcRoad">${lanes.join('')}</div>`;
  }

  wave(session) {
    const {boss, defense, round, waves, choices, activeTargets, active, freezes, hints} = session;
    const stage = this.find('.arcStage');
    stage.classList.toggle('royal', boss);
    stage.dataset.kind = choices.length ? 'pick' : defense ? 'battle' : 'spell';
    const name = boss ? '보스전' : defense ? '웨이브' : '문제';
    const label = `${name}   ${round} / ${round + waves.length}`;
    const title = `<div class="arcCaption">${label}<span class="arcTime"></span></div>`;
    const board = this.find('.arcBoard');
    if (choices.length) {
      board.innerHTML = title + this.stars(active.prompt, choices);
      const row = this.find('.stars');
      row.parentElement.style.minHeight = row.offsetHeight + 'px';
      this.find('.starChoice').focus({preventScroll: true});
    } else {
      const content = defense ? this.road(activeTargets, round, boss) :
        `<div class="spellBoss">${ghost(boss ? BOSS_SPRITE : 0)}<h2>${this.escapeHTML(active.prompt)}</h2></div>`;
      board.innerHTML = title + content + spellingForm(defense, freezes, hints);
      this.focusTarget(session);
      this.message(activeTargets.length === 2 ? '아는 단어부터 입력하세요. 힌트는 선택한 몬스터에 적용돼요.' :
        defense ? '성에 닿기 전에 영어로 입력하세요.' : '시간 제한 없이 철자를 입력하세요.');
    }
    this.draw(session);
  }

  message(text) {
    this.find('.arcMsg').textContent = text;
  }

  clearLane(lane) {
    this.find(`[data-lane="${lane}"]`).replaceChildren();
    this.find('input').value = '';
  }

  updateSound(enabled) {
    this.find('[data-arc=sound]').textContent = enabled ? '소리 켬' : '소리 끔';
  }

  updateFreeze(remainingUses) {
    this.find('[data-arc=freeze]').innerHTML = ice + '시간 정지 ' + remainingUses;
  }

  focusInput() {
    this.find('input')?.focus({preventScroll: true});
  }

  focusTarget({active, hints, freezes, freezeMs}) {
    for (const enemy of this.box.querySelectorAll('.enemy')) {
      enemy.setAttribute('aria-pressed', String(enemy.dataset.arc === 'enemy' + active.lane));
    }
    const hint = this.find('[data-arc=hint]');
    if (hint) {
      hint.disabled = !hints || active.hint;
      hint.textContent = '힌트 ' + hints;
      this.find('[data-arc=freeze]').disabled = !freezes || freezeMs > 0;
    }
    this.focusInput();
  }

  hint(session) {
    const {active} = session;
    const letters = Array.from(active.card.word);
    const text = `${letters[0]}… (${letters.length}자)`;
    this.find(`[data-arc=enemy${active.lane}] span`).textContent = active.card.meaning + ' / ' + text;
    this.focusTarget(session);
    this.message('첫 글자와 글자 수   ' + text);
  }

  draw({active, activeTargets, defense, freezeMs, freezes}) {
    const seconds = (freezeMs || active.remaining) / MS_PER_SECOND;
    this.find('.arcTime').textContent = !active.ms ? '시간 제한 없음' :
      (freezeMs > 0 ? '시간 정지 ' : '') + seconds.toFixed(1) + '초';
    const stars = this.find('.stars');
    if (stars) {
      const path = Math.max(0, stars.parentElement.clientHeight - stars.offsetHeight);
      const fraction = this.reducedMotion ? STILL_POSITION : 1 - active.remaining / active.ms;
      stars.style.transform = 'translateY(' + path * fraction + 'px)';
    }
    if (!defense) return;
    this.find('.arcStage').classList.toggle('frozen', freezeMs > 0);
    const freeze = this.find('[data-arc=freeze]');
    freeze.disabled = !freezes || freezeMs > 0;
    for (const target of activeTargets) {
      const sprite = this.find(`[data-arc=enemy${target.lane}]`);
      sprite.style.left = (100 * target.remaining / target.ms) + '%';
    }
  }

  panel(html) {
    this.find('.arcStage').classList.remove('frozen');
    this.find('.arcStage').dataset.kind = 'feedback';
    this.find('.arcBoard').innerHTML = `<div class="arcPanel">${html}</div>`;
    this.find('.arcBoard').scrollTop = 0;
    this.find('.arcGold')?.focus({preventScroll: true});
  }

  feedback(latest, next) {
    const rows = latest.map(entry => `<div class="solved"><b>${this.escapeHTML(entry.card.word)}</b>
      <span>${this.escapeHTML(entry.card.meaning)}</span>
      <small class="${entry.correct ? 'ok' : 'miss'}">${entry.status}${entry.gain ? ' +' + entry.gain + '점' : ''}${entry.hint ? ' (힌트)' : ''}</small></div>`);
    this.panel(rows.join('') + control('next', next, 'arcGold'));
  }

  finish({logs, practice, lives, points, lastType, deck}, retry) {
    this.find('[data-arc=pause]').textContent = '닫기';
    const count = logs.filter(entry => entry.correct).length;
    const rows = logs.map(entry => `<li><div>${entry.boss ? '<small>보스 </small>' : ''}<b>${this.escapeHTML(entry.card.word)}</b>
      <p>${this.escapeHTML(entry.card.meaning)}</p></div><span class="${entry.correct ? 'ok' : 'miss'}">${entry.status}
      ${entry.hint ? ' 힌트' : ''}${entry.errors ? ' 재입력 ' + entry.errors + '회' : ''}${practice ? '' : ' +' + entry.gain + '점'}</span></li>`);
    const title = practice ? '오답 연습 완료' : !lives ? '다시 도전해 보세요!' : '게임 완료!';
    const other = lastType === 'catch' ? 'Word Defense' : 'Word Catch';
    this.panel(`<h2>${title}</h2><p class="scoreText">${count} / ${logs.length} 정답${practice ? '' : '　★ ' + points + '점'}</p>
      <p>${!lives ? '체력을 모두 사용했어요. 푼 문제만 집계해요.' : '학습 기록과 다음 복습일은 그대로예요.'}</p>
      <ul class="gameLog">${rows.join('')}</ul><div class="arcActions">
      ${retry.length ? control('retry', '오답과 힌트 단어 다시 쓰기 (' + retry.length + '개)', 'arcGold') : ''}
      ${control('other', '같은 ' + deck.length + '개로 ' + other, retry.length ? '' : 'arcGold')}
      ${control('again', '다시 도전')}${control('exit', '게임 목록으로')}</div>`);
  }

  setPaused(paused) {
    const overlay = this.find('.arcOverlay');
    this.find('.arcStage').inert = this.find('.arcHud').inert = paused;
    overlay.hidden = !paused;
    if (paused) {
      overlay.innerHTML = `<div class="arcPanel"><h2>일시 정지</h2><p>나가면 이번 판의 점수가 사라져요.</p>
        ${control('resume', '계속하기', 'arcGold')}${control('exit', '게임 목록으로')}</div>`;
      this.find('[data-arc=resume]').focus({preventScroll: true});
    } else {
      const target = this.find('input') || this.find('.starChoice') || this.find('.arcGold');
      target?.focus({preventScroll: true});
    }
  }
}
