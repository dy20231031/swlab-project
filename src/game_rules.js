import {MS_PER_SECOND} from './config.js';
import {key} from './wordbook.js';
import {missProbability} from './review_planner.js';

const GAME_WORD_COUNT = 6;
export const CHOICE_COUNT = 3;
const DISTRACTOR_COUNT = CHOICE_COUNT - 1;
const SINGLE_LANE_ROUNDS = 2;
const BOSS_COUNT = {catch: 1, defense: 3};
const BASE_SCORE = 100;
const BOSS_TOTAL = 200;
const STREAK_BONUS = 10;
const MAX_BONUS_STEPS = 4;
const DEFENSE_SECONDS = {first: 14, second: 19, boss: 12};
const LONG_WORD_LENGTH = 10;
const EXTRA_SECONDS_PER_LETTER = 0.6;

export const CATCH_TIME_SECONDS = 7;
export const FREEZE_DURATION_MS = 5000;
export const STARTING_LIVES = 3;
export const STARTING_HINTS = 3;
export const STARTING_FREEZES = 2;

export function shuffle(cards) {
  const shuffled = cards.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

export function selectDeck(pool, mode) {
  const cards = mode === 'random' ? shuffle(pool) : pool;
  return cards.slice(0, GAME_WORD_COUNT);
}

function needsPractice(event) {
  return event?.kind === 'quiz' && (!event.firstCorrect || event.usedHint);
}

// 오늘 한 번이라도 틀렸거나 마지막 복습에 어려움이 있었던 단어를 먼저 고른다.
export function candidates(book, model, dateKey, now = Date.now()) {
  const today = dateKey(now);
  const latest = new Map(), practiced = new Set(), missed = new Set();
  for (const event of book.events) {
    latest.set(event.cardId, event);
    if (dateKey(event.at) !== today) continue;
    practiced.add(event.cardId);
    if (needsPractice(event)) missed.add(event.cardId);
  }
  const cards = book.cards.map(card => {
    const last = latest.get(card.id);
    const gap = Math.max(0, (now - card.lastReviewedAt) / MS_PER_SECOND);
    const risk = model && last ? missProbability(model, gap, card.right, card.wrong) : null;
    return {
      word: card.word, meaning: card.meaning, today: practiced.has(card.id), risk,
      focus: missed.has(card.id) || needsPractice(last), at: last?.at ?? 0
    };
  });
  return cards.sort((a, b) => Number(b.focus) - Number(a.focus) ||
    (b.risk ?? -1) - (a.risk ?? -1) || b.at - a.at);
}

function senses(meaning) {
  return key(meaning).split(/[,;/，、]/).map(part => part.trim()).filter(Boolean);
}

// 같은 단어와 뜻이 겹치는 보기는 제외하고, 부족한 보기만 예시 CSV에서 보충한다.
function alternatives(card, bank, examples) {
  const other = [], seen = new Set([key(card.word)]);
  const meanings = new Set(senses(card.meaning));
  for (const pool of [bank, examples]) {
    for (const candidate of shuffle(pool)) {
      const name = key(candidate.word);
      if (seen.has(name)) continue;
      seen.add(name);
      const parts = senses(candidate.meaning);
      if (parts.some(part => meanings.has(part))) continue;
      parts.forEach(part => meanings.add(part));
      other.push(candidate);
      if (other.length === DISTRACTOR_COUNT) return other;
    }
  }
  return other;
}

export function buildWaves(words, type) {
  const waves = [];
  // 방어 게임은 처음 두 단어를 한 개씩 연습하고 이후 두 개씩 출제한다.
  for (let i = 0; i < words.length;) {
    const count = type === 'defense' && i >= SINGLE_LANE_ROUNDS ? 2 : 1;
    waves.push(words.slice(i, i + count));
    i += count;
  }
  return waves;
}

export function mistakes(logs) {
  const missed = logs.filter(entry => !entry.correct || entry.hint || entry.errors);
  return [...new Set(missed.map(entry => entry.card))];
}

export function bossCards(deck, logs, type) {
  const missed = mistakes(logs);
  if (missed.length) return missed.slice(0, BOSS_COUNT[type]);
  // 모두 바로 맞힌 경우 예상 오답 확률이 가장 높은 한 단어를 고른다.
  const sorted = deck.slice().sort((a, b) => (b.risk ?? -1) - (a.risk ?? -1));
  return sorted.slice(0, 1);
}

function timeLimit(card, lane, choose, defense, boss) {
  if (choose) return CATCH_TIME_SECONDS * MS_PER_SECOND;
  if (!defense) return 0;
  const base = boss ? DEFENSE_SECONDS.boss : lane ? DEFENSE_SECONDS.second : DEFENSE_SECONDS.first;
  const extra = Math.max(0, card.word.length - LONG_WORD_LENGTH) * EXTRA_SECONDS_PER_LETTER;
  return (base + extra) * MS_PER_SECOND;
}

function spellingPrompt(card, bank) {
  // 뜻이 같으면 철자를 구별할 수 있는 접두어를 보여 준다.
  const others = bank.filter(item => item !== card && key(item.meaning) === key(card.meaning));
  if (!others.length) return card.meaning;
  const letters = Array.from(card.word);
  let length = 1;
  while (length < letters.length - 1) {
    const prefix = key(letters.slice(0, length).join(''));
    if (!others.some(other => key(other.word).startsWith(prefix))) break;
    length++;
  }
  return `${card.meaning} (${letters.slice(0, length).join('')}…, ${letters.length}자)`;
}

export function prepareWave(cards, bank, examples, type, boss) {
  const spelling = type !== 'catch' || boss;
  const distractors = spelling ? [] : alternatives(cards[0], bank, examples);
  const choose = distractors.length > 0;
  const targets = cards.map((card, lane) => {
    const ms = timeLimit(card, lane, choose, type === 'defense', boss);
    const prompt = spelling ? spellingPrompt(card, bank) : card.meaning;
    return {card, prompt, hint: false, errors: 0, ms, remaining: ms, lane};
  });
  return {targets, choices: choose ? shuffle([cards[0], ...distractors]) : []};
}

export function scoreAnswer({correct, hint, errors, streak, practice, boss, round, rounds}) {
  const clean = correct && !hint && !errors;
  const nextStreak = clean ? streak + 1 : 0;
  if (practice || !correct) return {gain: 0, nextStreak};

  // 보스가 여럿이면 기본 점수를 나누고 나눗셈의 나머지는 마지막에 준다.
  let base = BASE_SCORE;
  if (boss) {
    const share = Math.floor(BOSS_TOTAL / rounds);
    base = round === rounds ? BOSS_TOTAL - share * (round - 1) : share;
  }
  const bonus = Math.min(MAX_BONUS_STEPS, streak) * STREAK_BONUS;
  const gain = clean ? base + bonus : Math.round(base / 2);
  return {gain, nextStreak};
}
