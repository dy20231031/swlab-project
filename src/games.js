import {key} from './wordbook.js';
import {GameView, gameMenu, deckDescription} from './game_view.js';
import {
  CHOICE_COUNT, FREEZE_DURATION_MS, STARTING_LIVES, STARTING_HINTS, STARTING_FREEZES,
  candidates, selectDeck, shuffle, buildWaves, bossCards, prepareWave, mistakes, scoreAnswer
} from './game_rules.js';

// 게임은 단어장과 학습 이력을 읽기만 한다. 한 판의 답과 점수는 창을 닫으면 사라진다.
const TONES_HZ = {correct: [520, 780], wrong: [294, 220]};
let game = null;

export function closeGame() {
  game?.destroy();
  game = null;
}

export function showGames(root, {book, model, examples, dateKey, esc: escapeHTML, icon}) {
  const bank = candidates(book, model, dateKey);
  const today = bank.filter(card => card.today);
  root.innerHTML = gameMenu(today.length, icon);
  let mode, pool, deck;

  function select(nextMode) {
    mode = nextMode;
    pool = mode === 'today' ? today : bank;
    deck = selectDeck(pool, mode);
    for (const button of root.querySelectorAll('[data-pool]')) {
      button.setAttribute('aria-pressed', String(mode === button.dataset.pool));
    }
    for (const button of root.querySelectorAll('[data-play]')) button.disabled = !deck.length;
    const hasExamples = bank.length < CHOICE_COUNT && examples.length > 0;
    root.querySelector('.arcNote').innerHTML = deckDescription(mode, pool, deck, hasExamples);
  }

  select(today.length ? 'today' : 'rank');
  root.onclick = event => {
    const button = event.target.closest('button');
    if (!button || game) return;
    if (button.dataset.pool) return select(button.dataset.pool);
    if (!button.dataset.play) return;
    // 무작위 출제는 같은 범위로 다시 시작할 때에도 새로 고른다.
    if (mode === 'random') deck = selectDeck(pool, mode);
    game = new GameSession(deck, bank, examples, escapeHTML);
    game.begin(button.dataset.play);
  };
}

class GameSession {
  constructor(deck, bank, examples, escapeHTML) {
    this.deck = deck;
    this.bank = bank;
    this.examples = examples;
    this.view = new GameView(escapeHTML);
    this.events = new AbortController();
    this.sound = false;
    this.bindEvents();
  }

  get defense() {
    return this.type === 'defense';
  }

  get practice() {
    return this.type === 'practice';
  }

  bindEvents() {
    const {box} = this.view;
    const listen = (target, name, handler) => {
      target?.addEventListener(name, handler, {signal: this.events.signal});
    };
    listen(box, 'click', event => {
      const button = event.target.closest('[data-arc]');
      if (button) this.handleAction(button.dataset.arc);
    });
    listen(box, 'submit', event => {
      event.preventDefault();
      const answer = this.view.find('input')?.value;
      if (answer?.trim() && this.canAnswer()) this.answer(answer);
    });
    listen(box, 'cancel', event => {
      event.preventDefault();
      if (this.phase === 'end') closeGame();
      else this.setPaused(!this.paused);
    });
    listen(box, 'keydown', event => this.chooseByKey(event));
    listen(document, 'visibilitychange', () => {
      if (document.hidden) this.setPaused(true);
    });
    listen(window.visualViewport, 'resize', () => this.view.fit());
    listen(window.visualViewport, 'scroll', () => this.view.fit());
    listen(window, 'resize', () => this.view.fit());
  }

  chooseByKey(event) {
    if (event.isComposing || event.repeat || event.altKey || event.ctrlKey ||
        event.metaKey || event.target.matches('input')) return;
    const card = this.choices[Number(event.key) - 1];
    if (card && this.canAnswer()) {
      event.preventDefault();
      this.answer(card.word);
    }
  }

  destroy() {
    this.events.abort();
    cancelAnimationFrame(this.animation);
    this.audio?.close();
    this.view.box.close();
    this.view.box.remove();
  }

  tone(correct) {
    if (!this.sound) return;
    try {
      this.audio ??= new AudioContext();
      if (this.audio.state === 'suspended') this.audio.resume();
      const [firstHz, secondHz] = correct ? TONES_HZ.correct : TONES_HZ.wrong;
      const oscillator = this.audio.createOscillator();
      const volume = this.audio.createGain();
      const now = this.audio.currentTime;
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(firstHz, now);
      oscillator.frequency.setValueAtTime(secondHz, now + 0.09);
      volume.gain.setValueAtTime(0.055, now);
      volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
      oscillator.connect(volume).connect(this.audio.destination);
      oscillator.start();
      oscillator.stop(now + 0.31);
    } catch {
      // 오디오를 지원하지 않는 기기에서도 게임은 계속 진행한다.
    }
  }

  begin(type, retry = null) {
    cancelAnimationFrame(this.animation);
    this.lastType = type;
    this.type = retry ? 'practice' : type;
    this.points = 0;
    this.streak = 0;
    this.round = 0;
    this.lives = STARTING_LIVES;
    this.hints = STARTING_HINTS;
    this.freezes = STARTING_FREEZES;
    this.paused = false;
    this.boss = false;
    this.logs = [];
    this.waves = buildWaves(shuffle(retry || this.deck), this.type);
    this.view.begin(this.type, this.sound);
    this.advance();
  }

  advance() {
    cancelAnimationFrame(this.animation);
    if (!this.lives) return this.finish();
    if (!this.waves.length) {
      if (this.boss || this.practice) return this.finish();
      this.boss = true;
      this.waves = bossCards(this.deck, this.logs, this.type).map(card => [card]);
      this.round = 0;
    }
    this.round++;
    this.freezeMs = 0;
    this.waveStart = this.logs.length;
    const wave = prepareWave(this.waves.shift(), this.bank, this.examples, this.type, this.boss);
    this.activeTargets = wave.targets;
    this.choices = wave.choices;
    this.active = this.activeTargets[0];
    this.phase = 'play';
    this.view.stats(this);
    this.view.wave(this);
    this.startClock();
  }

  // 정지 효과가 끝난 프레임에서는 실제로 흐른 시간 중 남은 부분만 차감한다.
  update(now) {
    const elapsedMs = Math.max(0, now - this.previous);
    this.previous = now;
    const activeMs = Math.max(0, elapsedMs - this.freezeMs);
    this.freezeMs = Math.max(0, this.freezeMs - elapsedMs);
    for (const target of this.activeTargets) {
      target.remaining = Math.max(0, target.remaining - activeMs);
    }
    this.view.draw(this);
    const late = this.activeTargets.find(target => target.ms && target.remaining <= 0);
    if (!late) return true;
    this.resolve(late, false, '시간 초과');
    return false;
  }

  startClock() {
    cancelAnimationFrame(this.animation);
    if (!this.active.ms || this.phase !== 'play') return;
    this.previous = performance.now();
    const tick = () => {
      if (!this.paused && this.phase === 'play' && this.update(performance.now())) {
        this.animation = requestAnimationFrame(tick);
      }
    };
    this.animation = requestAnimationFrame(tick);
  }

  canAnswer() {
    // 키 입력과 다음 화면 갱신 사이에 제한 시간이 지나면 시간 초과를 먼저 처리한다.
    return !this.paused && this.phase === 'play' && (!this.active.ms || this.update(performance.now()));
  }

  answer(value) {
    const match = this.activeTargets.find(target => key(target.card.word) === key(value));
    if (match) return this.resolve(match, true, '정답');
    if (!this.defense) return this.resolve(this.active, false, '오답');
    this.active.errors++;
    this.tone(false);
    this.view.message('철자를 다시 확인해 보세요. 시간이 남으면 다시 쓸 수 있어요.');
    this.view.find('input').select();
  }

  resolve(target, correct, status) {
    cancelAnimationFrame(this.animation);
    const {gain, nextStreak} = scoreAnswer({
      correct, hint: target.hint, errors: target.errors, streak: this.streak,
      practice: this.practice, boss: this.boss, round: this.round, rounds: this.round + this.waves.length
    });
    this.streak = nextStreak;
    this.points += gain;
    if (this.defense && !correct) this.lives--;
    this.logs.push({...target, correct, status, boss: this.boss, gain});
    this.tone(correct);
    this.activeTargets = this.activeTargets.filter(item => item !== target);
    this.view.stats(this);
    if (this.activeTargets.length && this.lives) {
      this.view.clearLane(target.lane);
      this.active = this.activeTargets[0];
      this.view.focusTarget(this);
      this.view.message((correct ? '정답! +' + gain + '점' : '정답은 ' + target.card.word) + '   /   한 단어 더!');
      this.view.draw(this);
      this.startClock();
      return;
    }
    this.phase = 'feedback';
    const last = !this.lives || (!this.waves.length && (this.boss || this.practice));
    const next = last ? '결과 보기' : this.waves.length ? '계속하기' : '보스전 시작';
    this.view.feedback(this.logs.slice(this.waveStart), next);
  }

  finish() {
    cancelAnimationFrame(this.animation);
    this.phase = 'end';
    this.view.finish(this, mistakes(this.logs));
  }

  setPaused(paused) {
    if (this.phase === 'end' || this.paused === paused) return;
    this.paused = paused;
    this.view.setPaused(paused);
    if (paused) cancelAnimationFrame(this.animation);
    else this.startClock();
  }

  handleAction(action) {
    if (action === 'exit') return closeGame();
    if (this.paused) {
      if (action === 'resume') this.setPaused(false);
      return;
    }
    if (action === 'pause') return this.phase === 'end' ? closeGame() : this.setPaused(true);
    if (action === 'sound') {
      this.sound = !this.sound;
      this.view.updateSound(this.sound);
      return this.tone(true);
    }
    if (this.phase === 'end') {
      if (action === 'retry') this.begin(this.lastType, mistakes(this.logs));
      if (action === 'again') this.begin(this.lastType);
      if (action === 'other') this.begin(this.lastType === 'catch' ? 'defense' : 'catch');
      return;
    }
    if (action === 'next' && this.phase === 'feedback') return this.advance();
    if (this.canAnswer()) this.playAction(action);
  }

  playAction(action) {
    if (action.startsWith('pick')) return this.answer(this.choices[Number(action.slice('pick'.length))].word);
    if (action.startsWith('enemy')) {
      this.active = this.activeTargets.find(target => target.lane === Number(action.slice('enemy'.length)));
      return this.view.focusTarget(this);
    }
    if (action === 'skip') return this.resolve(this.active, false, '건너뜀');
    if (action === 'freeze' && this.freezes > 0 && !this.freezeMs) {
      this.freezeMs = FREEZE_DURATION_MS;
      this.freezes--;
      this.view.updateFreeze(this.freezes);
      this.view.draw(this);
      this.view.focusInput();
    }
    if (action === 'hint' && this.hints && !this.active.hint) {
      this.active.hint = true;
      this.hints--;
      this.view.hint(this);
    }
  }
}
