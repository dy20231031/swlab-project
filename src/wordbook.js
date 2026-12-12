// 한 브라우저의 개인 단어장. 모든 변경은 단어와 이력을 한 번에 저장한다.
import {MAX_WORD_LENGTH, MAX_MEANING_LENGTH, MAX_REVIEW_DAYS} from './config.js';
import {finishCard} from './review_planner.js';

export const KEY = 'recallme.wordbook.v1';
export const clean = text => text.normalize('NFC').trim().replace(/\s+/gu, ' ');
export const key = text => clean(text).toLowerCase().replace(/[’‘]/g, "'");
export const emptyBook = () => ({version: 1, cards: [], events: []});

function fields(word, meaning) {
  if (typeof word !== 'string' || typeof meaning !== 'string') throw Error('단어와 뜻을 확인해 주세요.');
  word = clean(word);
  meaning = clean(meaning);
  if (!word || !meaning || !/[a-z]/i.test(word) || /^[=+@\-]/.test(word) || /^[=+@\-]/.test(meaning)) {
    throw Error('영어 철자와 뜻을 입력해 주세요. 수식 기호로 시작할 수 없어요.');
  }
  if (word.length > MAX_WORD_LENGTH || meaning.length > MAX_MEANING_LENGTH) {
    throw Error(`단어는 ${MAX_WORD_LENGTH}자, 뜻은 ${MAX_MEANING_LENGTH}자 이내로 입력해 주세요.`);
  }
  return {word, meaning};
}
function newCard(values, now) {
  return {...values, id: crypto.randomUUID(), createdAt: now, right: 0, wrong: 0,
    lastReviewedAt: null, dueDate: null};
}

export function putCard(book, word, meaning, id = null) {
  const values = fields(word, meaning);
  if (book.cards.some(c => c.id !== id && key(c.word) === key(word))) {
    throw Error('이미 등록한 단어예요. 단어장에 있는 뜻을 수정할 수 있어요.');
  }
  if (id && !book.cards.some(c => c.id === id)) throw Error('수정할 단어를 찾을 수 없어요.');
  const cards = id ? book.cards.map(c => c.id === id ? {...c, ...values} : c)
                   : [newCard(values, Date.now()), ...book.cards];
  return {...book, cards};
}

export function removeCard(book, id) {
  return {...book, cards: book.cards.filter(c => c.id !== id), events: book.events.filter(e => e.cardId !== id)};
}

// CSV의 큰따옴표, 큰따옴표 안의 쉼표와 개행, 연속된 두 큰따옴표를 구분한다.
function readRows(text) {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const rows = [];
  let row = [], cell = '', quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = i === text.length ? '\n' : text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i+1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (ch === ',' || ch === '\n') {
      row.push(cell.trim());
      cell = '';
      closed = false;
      if (ch === '\n') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else if (ch === '"' && !cell.trim() && !closed) {
      quoted = true;
      cell = '';
    } else if (ch === '"' || (closed && ch.trim())) {
      throw Error('CSV의 큰따옴표 위치를 확인해 주세요.');
    } else cell += ch;
  }
  if (quoted) throw Error('닫히지 않은 큰따옴표가 있어요.');
  return rows;
}

export function importPlan(text, cards) {
  const rows = readRows(text);
  if (!rows.length) throw Error('CSV에 단어가 없어요.');
  const header = rows[0].map(key);
  if (['word','english','단어','영어','영단어','영어 단어'].includes(header[0]) &&
      ['meaning','뜻','의미','korean','한국어','한국어 뜻','해석'].includes(header[1])) rows.shift();
  const seen = new Set(cards.map(c => key(c.word)));
  const items = [];
  let duplicate = 0, invalid = 0;
  if (!rows.length) throw Error('제목 아래에 단어와 뜻을 채워 주세요.');
  for (const row of rows) {
    if (row.length !== 2) { invalid++; continue; }
    try {
      const item = fields(...row);
      const name = key(item.word);
      if (seen.has(name)) { duplicate++; continue; }
      seen.add(name);
      items.push(item);
    } catch { invalid++; }
  }
  return {items, duplicate, invalid};
}

export function addBatch(book, items) {
  const now = Date.now();
  return {...book, cards: [...items.map(item => newCard(item, now)), ...book.cards]};
}

export function toCSV(cards) {
  const quote = s => '"' + s.replace(/"/g, '""') + '"';
  return '\uFEFFword,meaning\r\n' + cards.map(c => [c.word,c.meaning].map(quote).join(',')).join('\r\n');
}

export function recordAttempt(book, model, id, {kind, answer = '', usedHint = false, startedAt}, now) {
  const old = book.cards.find(c => c.id === id);
  if (!old) throw Error('학습 중인 단어를 찾을 수 없어요.');
  const isQuiz = kind === 'quiz';
  const firstCorrect = isQuiz ? key(old.word) === key(answer) : null;
  const {card, schedule} = finishCard(model, old, {kind, firstCorrect, usedHint}, now);
  const event = {cardId:id, at:now, word:old.word, meaning:old.meaning, kind, answer:clean(answer),
    firstCorrect, usedHint, durationMs:Math.max(0, now-startedAt), dueDate:card.dueDate,
    days:schedule.days, reason:schedule.reason};
  return {...book, cards:book.cards.map(c => c.id === id ? card : c), events:[...book.events, event]};
}

function dayOK(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === value;
}

// 외부 파일을 복원할 때 필요한 필드만 읽고 카드별 누적 횟수와 마지막 일정을 검산한다.
export function parseBook(raw) {
  const fail = () => { throw Error('단어장 형식이나 학습 이력이 올바르지 않아요. 원본 백업 파일을 확인해 주세요.'); };
  let data;
  try { data = JSON.parse(raw); } catch { fail(); }
  if (data?.version !== 1 || !Array.isArray(data.cards) || !Array.isArray(data.events)) fail();
  const number = n => Number.isSafeInteger(n) && n >= 0;
  const time = n => number(n) && n <= Date.now() + 1000;
  const seen = new Set(), totals = new Map();
  const cards = data.cards.map(row => {
    if (!row) fail();
    const {id, word, meaning, createdAt, right, wrong, lastReviewedAt, dueDate} = row;
    const v = fields(word,meaning);
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/i.test(id) || totals.has(id) || seen.has(key(word)) ||
        !time(createdAt) || !number(right) || !number(wrong) ||
        !(lastReviewedAt === null && dueDate === null || time(lastReviewedAt) && dayOK(dueDate))) fail();
    seen.add(key(word));
    totals.set(id, {right:0,wrong:0,at:null,due:null});
    return {...v, id, createdAt, right, wrong, lastReviewedAt, dueDate};
  });
  const events = data.events.map(row => {
    if (!row) fail();
    const {cardId, at, word, meaning, kind, answer, firstCorrect, usedHint, durationMs, dueDate, days, reason} = row;
    const v = fields(word,meaning);
    const sum = totals.get(cardId);
    if (!sum || !time(at) || !number(durationMs) || !dayOK(dueDate) || !number(days) || days<1 || days > MAX_REVIEW_DAYS ||
        typeof answer !== 'string' || answer.length > MAX_WORD_LENGTH || typeof usedHint !== 'boolean') fail();
    if (kind === 'learn') {
      if (sum.at !== null || firstCorrect !== null || usedHint || answer !== '' || reason !== 'new') fail();
    } else if (kind === 'quiz') {
      if (sum.at === null || at < sum.at || firstCorrect !== (key(word) === key(answer)) ||
          !['threshold','limit','hint','wrong'].includes(reason)) fail();
      if (firstCorrect) sum.right++;
      else sum.wrong++;
    } else fail();
    sum.at = at;
    sum.due = dueDate;
    return {...v,cardId,at,kind,answer,firstCorrect,usedHint,durationMs,dueDate,days,reason};
  });
  for (const c of cards) {
    const t = totals.get(c.id);
    if (c.right !== t.right || c.wrong !== t.wrong || c.lastReviewedAt !== t.at || c.dueDate !== t.due) fail();
  }
  return {version:1,cards,events};
}

let lastRead;
export function loadBook() {
  lastRead = localStorage.getItem(KEY);
  return lastRead === null ? emptyBook() : parseBook(lastRead);
}
export function saveBook(book) {
  if (localStorage.getItem(KEY) !== lastRead) throw Error('다른 탭에서 값이 바뀌었어요. 새로고침 후 다시 시도해 주세요.');
  const raw = JSON.stringify(book);
  try { localStorage.setItem(KEY, raw); }
  catch { throw Error('저장하지 못했어요. 브라우저 저장 공간과 사이트 설정을 확인해 주세요.'); }
  lastRead = raw;
}
