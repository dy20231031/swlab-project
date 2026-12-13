import {MAX_WORD_LENGTH, MAX_MEANING_LENGTH, MS_PER_SECOND} from './config.js';
import {loadModel, planSession, localDate as dateKey} from './review_planner.js';
import {KEY, key, loadBook, saveBook, putCard, removeCard, importPlan, addBatch, toCSV, parseBook, recordAttempt} from './wordbook.js';
import {startStudy} from './study.js';
import {showGames, closeGame} from './games.js';
import {historyData, overviewHTML, missedWords} from './study_report.js';

const appName = document.querySelector('.brand').textContent.trim();
const $ = id => document.getElementById(id);
const modal = $('modal');
const PAGE_SIZE = 10;
const CSV_PREVIEW_ROWS = 5;
const MAX_UPLOAD_MB = 6;
const SESSION_OPTIONS = [5, 10, 15];
const DEFAULT_MINUTES = 10;
const MAX_MINUTES = 180;
const DATE_CHECK_MS = 30_000;
const TOAST_MS = 3200;
const DOWNLOAD_CLEANUP_MS = 5000;
const overview = document.createElement('section');
overview.id = 'overview';
$('heading').before(overview);
let period = 7, selected = -1, report, visibleEvents = [];
const escapeHTML = text => String(text).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const icon = name => '<svg class="i" aria-hidden="true"><use href="#i-'+name+'"/></svg>';
const createButton = (action, label, symbol='', style='', id='') =>
  '<button type="button" class="'+style+'" data-action="'+action+'" data-id="'+escapeHTML(id)+'">'+
  (symbol ? icon(symbol) : '')+label+'</button>';
const pad = n => String(n).padStart(2,'0');
function dayLabel(value) {
  if (!value) return '—';
  const now = Date.now();
  if (value === dateKey(now)) return '오늘';
  if (value === dateKey(now, 1)) return '내일';
  const [y,m,d] = value.split('-').map(Number);
  return (y===new Date().getFullYear()?'':y+'년 ')+m+'월 '+d+'일';
}
function timeLabel(ms) {
  const d = new Date(ms);
  return dayLabel(dateKey(ms))+' '+pad(d.getHours())+':'+pad(d.getMinutes());
}
const state = c => !c.dueDate ? 'new' : c.dueDate <= dateKey() ? 'due' : 'later';
const label = {new:'새 단어',due:'오늘 복습',later:'복습 예정',learn:'첫 학습',hit:'정답',miss:'오답',hint:'힌트 사용'};
const pill = k => '<span class="pill '+k+'">'+label[k]+'</span>';
const eventType = e => e.kind === 'learn' ? 'learn' : e.firstCorrect ? 'hit' : 'miss';

let book, model, examples, modelError='', exampleError='', page=1, filter='all', minutes=DEFAULT_MINUTES, custom=false;
let preview=null, restoring=null, studying=false, toastTimer, lastDay=dateKey();
const isHistory = () => location.hash==='#history';
const isStarter = () => !book.cards.length && !isHistory();

function toast(message) {
  $('toast').textContent=message;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$('toast').classList.remove('show'), TOAST_MS);
}
function fail(err) {
  const message=err?.message || String(err);
  if (modal.open && $('dialogError')) {
    $('dialogError').textContent=message;
    $('dialogError').hidden=false;
    $('dialogError').scrollIntoView({block:'nearest'});
  } else toast(message);
}
function save(next) {
  saveBook(next);
  book=next;
}
function show(title,content) {
  modal.innerHTML='<div class="row between modalHead"><h2 id="modalTitle">'+title+'</h2>'+
    '<button type="button" class="icon plain" data-action="close" aria-label="닫기">'+icon('cross')+'</button></div>'+
    '<div class="dialogBody"><div id="dialogError" class="error" role="alert" hidden></div>'+content+'</div>';
  if (!modal.open) modal.showModal();
  modal.scrollTop=0;
  modal.querySelector('[autofocus]')?.focus();
}
function close() {
  modal.close();
  modal.replaceChildren();
  preview=restoring=null;
}
function saved(next, message) {
  save(next);
  close();
  if (isHistory()) location.hash='book';
  resetView();
  toast(message);
}
function resetView() {
  filter='all'; page=1; $('search').value='';
  $('sort').innerHTML=(isHistory() ? [['recent','최신순'],['old','오래된 순']] :
    [['recent','등록순'],['abc','알파벳순'],['wrong','오답 많은 순'],['due','복습일순']])
    .map(([value,name])=>'<option value="'+value+'">'+name+'</option>').join('');
  render();
}

function hero() {
  const today=new Date().toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'long'});
  let out='<div class="stamp">'+icon('cal')+today+'</div>';
  if (isStarter()) {
    out+='<h1>나만의 단어장을 만들어요</h1><p>영어 단어와 뜻을 등록하면 풀이 기록에 맞춰 복습할 단어를 골라드려요.</p>'+
      '<div class="row heroActions">'+createButton('add','단어 추가','plus','primary')+createButton('import','CSV 가져오기','up')+'</div>';
  } else {
    let plan;
    if (model) {
      const now=Date.now();
      try { plan=planSession(model,book.cards,{startedAt:now,now,minutes}); }
      catch (e) { modelError=e.message; }
    }
    const total=plan?.total||0;
    const fresh=plan?.queue.filter(item=>item.kind==='new').length||0;
    const due=total-fresh;
    const next=book.cards.map(c=>c.dueDate).filter(Boolean).sort()[0];
    if (!plan) {
      out+='<h1>추천 기능을 확인해 주세요</h1><p>'+escapeHTML(modelError)+'</p>'+createButton('reload','다시 불러오기','','topGap');
    } else if (total) {
      out+='<h1>오늘은 <em>'+total+'개</em>를 학습해요</h1><p>'+
        (due && fresh ? '복습할 단어 '+due+'개를 먼저 보고, 새 단어 '+fresh+'개를 익혀요.' :
          due ? '복습일이 된 단어 중 다시 틀릴 가능성이 높은 단어부터 시작해요.' :
          '새 단어의 뜻을 익히면 내일 첫 복습을 할 수 있어요.')+'</p>'+
        '<div class="row heroActions"><div class="seg" role="group" aria-label="공부 시간">'+
        SESSION_OPTIONS.map(n=>'<button data-action="time" data-id="'+n+'" aria-pressed="'+(!custom && n===minutes)+'">'+n+'분</button>').join('')+
        '<button data-action="custom" aria-pressed="'+custom+'">'+(custom?minutes+'분':'직접')+'</button></div>'+
        createButton('start','학습 시작'+icon('arrow'),'','primary')+'</div>';
    } else {
      out+='<h1>오늘의 학습을 마쳤어요!</h1><p>다음 복습은 '+escapeHTML(dayLabel(next))+'이에요. 단어를 선택해 미리 복습할 수도 있어요.</p>'+
        '<div class="row heroActions">'+createButton('history','학습 기록 보기','clock','primary')+'</div>';
    }
  }
  $('heroText').innerHTML=out;
}
function render() {
  if (!book) return;
  const log=isHistory(), starter=isStarter();
  const games=location.hash==='#games';
  document.title=appName+' | '+(games?'미니게임':log?'학습 기록':'내 단어장');
  $('navGames').setAttribute('aria-current',games?'page':'false');
  $('navHistory').setAttribute('aria-current',log?'page':'false');
  $('navBook').setAttribute('aria-current',log || games?'false':'page');
  $('hero').hidden=log || games;
  $('panel').hidden=games;
  overview.hidden=!log;
  $('arcade').hidden=!games;
  if (games) {
    showGames($('arcade'), {book, model, examples, dateKey, esc: escapeHTML, icon});
    return;
  }
  closeGame();
  if (log) {
    report=historyData(book.events,period);
    if (!report.bins[selected]) selected=-1;
    visibleEvents=selected<0 ? report.events : report.bins[selected].events;
    overview.innerHTML=overviewHTML(report,period,selected,icon);
  }
  $('tools').hidden=starter || (log && !visibleEvents.length);
  if (!log) hero();
  const title=log?(selected<0?'학습 내역':report.bins[selected].title):starter?'예시 단어장':'내 단어장';
  const n=log?visibleEvents.length:starter?examples.length:book.cards.length;
  const actions=log ? (selected<0 ? createButton('book','단어장으로','book','small') :
    createButton('bin','선택 해제','cross','small','-1')) :
    starter ? (n ? createButton('sampleAll',n+'개 모두 담기','plus','small') : '') :
      createButton('import','CSV 가져오기','up','small')+createButton('add','단어 추가','plus','small ink');
  $('heading').innerHTML='<h2>'+title+' <span class="count">'+n.toLocaleString('ko-KR')+'</span></h2>'+
    '<div class="row controls">'+actions+'</div>';
  renderList();
}
function listRows(log, starter) {
  const query=key($('search').value);
  let rows=log?[...visibleEvents].reverse():starter?examples.map((x,i)=>({...x,id:i})):[...book.cards];
  if (!starter) {
    const tags=log?['all','learn','hit','miss','hint']:['all','new','due','later'];
    const matches=(item,tag)=>tag==='all' || (log ? (tag==='hint'?item.usedHint:eventType(item)===tag) : state(item)===tag);
    $('filters').innerHTML=tags.map(tag=>{
      const name=tag==='all'?'전체':label[tag];
      const count=rows.filter(item=>matches(item,tag)).length;
      return '<button data-action="filter" data-id="'+tag+'" aria-pressed="'+(filter===tag)+'">'+name+' <span>'+count+'</span></button>';
    }).join('');
    rows=rows.filter(item=>matches(item,filter) && (key(item.word).includes(query)||key(item.meaning).includes(query)));
    const order=$('sort').value;
    if(order==='old') rows.reverse();
    if(order==='abc') rows.sort((a,b)=>a.word.localeCompare(b.word,'en',{sensitivity:'base'}));
    if(order==='wrong') rows.sort((a,b)=>b.wrong-a.wrong);
    if(order==='due') rows.sort((a,b)=>(a.dueDate||'9999').localeCompare(b.dueDate||'9999'));
  }
  return rows;
}

function renderRow(item, log, starter) {
  const wordHtml='<b class="word" lang="en">'+escapeHTML(item.word)+'</b>';
  const meaningHtml='<span class="meaning">'+escapeHTML(item.meaning)+'</span>';
  if(starter) {
    return '<div class="line">'+wordHtml+meaningHtml+'<button data-action="sample" data-id="'+item.id+'" class="lite small" aria-label="'+escapeHTML(item.word)+' 담기">'+icon('plus')+'담기</button></div>';
  }
  let html='<button class="line entry" data-action="detail" data-id="'+escapeHTML(log?item.cardId:item.id)+'">';
  if (log) {
    html+='<span>'+wordHtml+meaningHtml+'</span><span class="when">'+timeLabel(item.at)+'</span><span class="tag">'+pill(eventType(item))+
      (item.usedHint?' <small>힌트</small>':'')+'</span><span class="answer">'+(item.kind==='learn'?'—':escapeHTML(item.answer||'무응답'))+'</span>';
  } else {
    html+=wordHtml+meaningHtml+'<span class="tag">'+pill(state(item))+'</span><span class="ratio">'+
      (item.right+item.wrong ? '<b>'+item.right+'</b> / '+item.wrong : '—')+'</span>';
  }
  html+='<span class="next">'+dayLabel(item.dueDate)+'</span>'+icon('right')+'</button>';
  return html;
}

function renderList() {
  const log = isHistory(), starter = isStarter();
  const rows = listRows(log, starter);
  const pages=Math.ceil(rows.length/PAGE_SIZE);
  page=Math.max(1,Math.min(page,pages));
  const start=(page-1)*PAGE_SIZE;
  const labels=log?['단어와 뜻','학습 시각','결과','나의 답','다음 복습']:
    starter?['영어 단어','한국어 뜻','']:['영어 단어','한국어 뜻','학습 상태','정답 / 오답','다음 복습'];
  let html='<div class="table '+(starter?'starter':log?'logs':'')+'"><div class="line columns">'+
      labels.map(s=>'<span>'+s+'</span>').join('')+'</div>';
  for (const item of rows.slice(start, start + PAGE_SIZE)) {
    html += renderRow(item, log, starter);
  }
  if (log && !visibleEvents.length) {
    $('list').innerHTML='<div class="empty">'+icon('clock')+'<h3>'+
      (book.events.length?'이 기간에는 학습 기록이 없어요':'첫 학습을 기다리고 있어요')+
      '</h3>'+(book.events.length ? createButton('period','전체 기록 보기','','small','0') :
        createButton('book','단어장 열기','','small'))+'</div>';
    $('paging').replaceChildren();
    return;
  }
  $('list').innerHTML=rows.length ? html+'</div>' : '<div class="empty">'+icon(log?'clock':'book')+
    '<h3>'+(starter?escapeHTML(exampleError||'단어를 등록해 주세요.'):'조건에 맞는 단어가 없어요')+
    '</h3>'+(starter?'':createButton('reset','검색과 필터 초기화','','small'))+'</div>';
  $('paging').innerHTML=pages<=1?'':'<span>'+(start+1)+'–'+Math.min(start+PAGE_SIZE,rows.length)+' / '+rows.length+'</span>'+
    '<div class="row controls"><button data-action="prev" aria-label="이전 페이지" '+(page===1?'disabled':'')+'>'+icon('right')+'</button>'+
    page+' / '+pages+'<button data-action="next" aria-label="다음 페이지" '+(page===pages?'disabled':'')+'>'+icon('right')+'</button></div>';
}

function editor(c) {
  show(c?'단어 수정':'단어 추가','<form id="editor" data-id="'+escapeHTML(c?.id||'')+'">'+
    '<label>영어 단어<input name="word" autofocus required maxlength="'+MAX_WORD_LENGTH+'" placeholder="achieve" value="'+escapeHTML(c?.word||'')+'" autocomplete="off"></label>'+
    '<label>한국어 뜻<input name="meaning" required maxlength="'+MAX_MEANING_LENGTH+'" placeholder="달성하다" value="'+escapeHTML(c?.meaning||'')+'" autocomplete="off"></label>'+
    (c?'<p class="sub">수정해도 이 단어의 기존 학습 기록과 복습일은 유지돼요.</p>':'')+
    '<div class="actions">'+createButton('close','취소')+'<button class="primary">'+(c?'변경 저장':'단어 추가')+'</button></div></form>');
}
function details(c) {
  const events=book.events.filter(e=>e.cardId===c.id).reverse();
  const rows=events.map(e=>'<li><div class="row between"><time>'+timeLabel(e.at)+'</time><span>'+pill(eventType(e))+(e.usedHint?' '+pill('hint'):'')+'</span></div>'+
    '<div class="sub">'+(e.kind==='quiz'?'입력한 답 <b>'+escapeHTML(e.answer||'무응답')+'</b> / ':'')+
    (e.durationMs / MS_PER_SECOND).toFixed(1)+'초 / '+e.days+'일 뒤 복습</div></li>').join('');
  const isNew=!c.dueDate;
  show('단어 정보','<div class="row between">'+pill(state(c))+'<div class="row controls">'+createButton('edit','수정','edit','plain small',c.id)+
    createButton('delete','삭제','','plain small danger',c.id)+'</div></div><div class="featureWord"><strong lang="en">'+escapeHTML(c.word)+'</strong>'+escapeHTML(c.meaning)+'</div>'+
    '<div class="stats"><span>정답 <b>'+c.right+'회</b></span><span>오답 <b>'+c.wrong+'회</b></span><span>다음 복습 <b>'+dayLabel(c.dueDate)+'</b></span></div>'+
    '<h3>학습 기록 '+events.length+'건</h3>'+(rows?'<ul class="events">'+rows+'</ul>':'<p class="sub">단어를 처음 익히면 내일 복습할 수 있어요.</p>')+
    (state(c)==='later'?'<p class="sub">미리 복습하면 이번 응답으로 다음 복습일을 다시 정해요.</p>':'')+
    (model?createButton('single',(isNew?'단어 익히기':state(c)==='later'?'미리 복습하기':'복습하기')+icon('arrow'),'','primary wide topGap',c.id):''));
}
function importBox() {
  preview=null;
  show('CSV 가져오기','<p>첫 열에는 영어 단어, 두 번째 열에는 한국어 뜻을 넣어 주세요. UTF-8 CSV 파일을 사용할 수 있어요.</p>'+
    '<label class="file">CSV 파일 선택<input type="file" id="csv" accept=".csv,text/csv"></label>'+
    '<div class="row between"><a href="./data/sample_words.csv" download>예시 CSV 받기</a>'+
    createButton('examples','예시 단어 불러오기','','plain small')+'</div><div id="preview"></div>');
}
function previewCSV(text) {
  preview=importPlan(text,book.cards);
  const {items,duplicate,invalid}=preview;
  $('preview').innerHTML='<div class="notice">추가 '+items.length+'개 / 중복 '+duplicate+'개 / 형식 오류 '+invalid+'개</div>'+
    '<p class="sub">중복과 형식 오류는 건너뛰고 기존 기록은 유지해요.</p>'+
    '<ul class="events">'+items.slice(0, CSV_PREVIEW_ROWS).map(c=>'<li><b>'+escapeHTML(c.word)+'</b>　'+escapeHTML(c.meaning)+'</li>').join('')+'</ul>'+
    (items.length > CSV_PREVIEW_ROWS?'<p class="sub">외 '+(items.length - CSV_PREVIEW_ROWS)+'개</p>':'')+
    (items.length?createButton('confirmCSV',items.length+'개 추가','','primary wide topGap'):'');
}
function dataBox() {
  restoring=null;
  const restoreField='<label class="file">전체 백업 복원<input id="restore" type="file" accept=".json,application/json"></label><div id="restorePreview"></div>';
  if (!book) {
    show('단어장 복구','<p>저장된 단어장을 읽지 못했어요. 원본을 먼저 내려받고, 이전에 만든 정상 백업을 선택하세요.</p>'+
      createButton('rawBackup','현재 원본 저장','down','wide topGap')+restoreField);
    return;
  }
  show('데이터 관리','<p>단어 '+book.cards.length+'개와 학습 기록 '+book.events.length+'건을 이 브라우저에 저장하고 있어요.</p>'+
    '<p class="sub">다른 기기나 주소에서 계속하려면 전체 백업을 받아서 옮겨 주세요. 사이트 데이터를 지우면 기록도 사라져요.</p>'+
    createButton('backup','전체 백업 받기 (JSON)','down','wide primary topGap')+
    createButton('export','단어와 뜻만 받기 (CSV)','down','wide topGap')+
    restoreField);
}
function download(data,type,name) {
  const url=URL.createObjectURL(new Blob([data],{type}));
  const a=document.createElement('a');
  a.href=url; a.download=appName.replace(/\s+/g, '')+'_'+dateKey()+name; a.click();
  setTimeout(()=>URL.revokeObjectURL(url), DOWNLOAD_CLEANUP_MS);
}

function study(id, practice = null) {
  if (!model && !practice) throw Error('모델을 불러올 수 없어요.');
  close();
  studying=true;
  try {
    startStudy({
      modal,model,minutes,id,icon,esc: escapeHTML,dayLabel,practice,getBook:()=>book,
      record:(cardId,attempt,now)=>save(recordAttempt(book,model,cardId,attempt,now)),
      done:()=>{ studying=false; close(); render(); }
    });
  } catch(e) { studying=false; close(); throw e; }
}

function action(name,id) {
  const card=book?.cards.find(c=>c.id===id);
  switch(name) {
    case 'rawBackup': {
      const raw=localStorage.getItem(KEY);
      if (raw===null) throw Error('저장된 원본을 찾지 못했어요.');
      download(raw,'application/json','_original.json');
      break;
    }
    case 'close': close(); break;
    case 'reload': location.reload(); break;
    case 'book': case 'history': location.hash=name; break;
    case 'add': editor(); break;
    case 'detail': details(card); break;
    case 'edit': editor(card); break;
    case 'delete':
      show('단어를 삭제할까요?', '<p><b>'+escapeHTML(card.word)+'</b>의 뜻과 학습 기록도 함께 삭제돼요. 되돌릴 수 없어요.</p>'+
        '<div class="actions">'+createButton('detail','취소','','',id)+createButton('remove','삭제하기','','remove',id)+'</div>'); break;
    case 'remove': saved(removeCard(book,id),'단어를 삭제했어요.'); break;
    case 'sample': {
      const c=examples[Number(id)];
      saved(putCard(book,c.word,c.meaning),'단어를 담았어요.'); break;
    }
    case 'sampleAll': saved(addBatch(book,examples),'예시 단어 '+examples.length+'개를 담았어요.'); break;
    case 'import': importBox(); break;
    case 'examples': previewCSV(toCSV(examples)); break;
    case 'confirmCSV': saved(addBatch(book,preview.items),preview.items.length+'개를 추가했어요.'); break;
    case 'data': dataBox(); break;
    case 'export': download(toCSV(book.cards),'text/csv;charset=utf-8','_words.csv'); break;
    case 'backup': download(JSON.stringify(book),'application/json','_backup.json'); break;
    case 'confirmRestore':
      if (!restoring) throw Error('복원할 백업 파일을 선택하세요.');
      saved(restoring,'백업을 복원했어요.');
      $('alert').hidden=true;
      break;
    case 'time': minutes=Number(id); custom=false; hero(); break;
    case 'custom': show('학습 시간 설정','<form id="customTime"><label>공부할 시간 (1~'+MAX_MINUTES+'분)<input type="number" id="duration" min="1" max="'+MAX_MINUTES+'" step="1" value="'+minutes+'" required autofocus></label>'+
      '<div class="actions">'+createButton('close','취소')+'<button class="primary">적용</button></div></form>'); break;
    case 'filter': page=1; filter=id; renderList(); break;
    case 'reset': resetView(); break;
    case 'prev': case 'next': page+=name==='prev'?-1:1; renderList(); $('heading').scrollIntoView({block:'start'}); break;
    case 'period': period=Number(id); selected=-1; resetView(); break;
    case 'bin':
      selected=selected===Number(id)?-1:Number(id);
      resetView();
      if(selected>=0) $('heading').scrollIntoView({block:'nearest'});
      break;
    case 'practice': study(null,missedWords(report.events)); break;
    case 'start': study(); break;
    case 'single': study(id); break;
  }
}

document.addEventListener('click',e=>{
  const target=e.target.closest('[data-action]');
  if (!target || studying) return;
  // 단어장을 읽지 못한 상태에서는 백업과 복원만 허용한다.
  if (!book && !['data','close','rawBackup','confirmRestore'].includes(target.dataset.action)) return;
  try { action(target.dataset.action,target.dataset.id); } catch(err) { fail(err); }
});
modal.addEventListener('submit',e=>{
  e.preventDefault();
  if (studying) return;
  try {
    if (e.target.id==='editor') {
      const data=new FormData(e.target);
      const id=e.target.dataset.id;
      saved(putCard(book,data.get('word'),data.get('meaning'),id||null),id?'수정했어요.':'단어를 추가했어요.');
    } else if(e.target.id==='customTime') {
      minutes=Number($('duration').value); custom=true; close(); hero();
    }
  } catch(err) { fail(err); }
});
modal.addEventListener('change',async e=>{
  const input=e.target, file=input.files?.[0];
  if (!file) return;
  const csv=input.id==='csv';
  if (!csv) restoring=null;
  $(csv?'preview':'restorePreview').replaceChildren();
  $('dialogError').hidden=true;
  try {
    if (file.size > MAX_UPLOAD_MB * 1_000_000) throw Error(`${MAX_UPLOAD_MB}MB 이하 파일을 선택해 주세요.`);
    const bytes=await file.arrayBuffer();
    if (!modal.contains(input) || file!==input.files[0]) return;
    let text;
    try { text=new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
    catch { throw Error('파일을 UTF-8 형식으로 저장한 후 다시 선택해 주세요.'); }
    if (csv) previewCSV(text);
    else {
      restoring=parseBook(text);
      $('restorePreview').innerHTML='<p class="error">현재 데이터를 모두 교체해요. 기존 기록이 필요하면 먼저 백업해 주세요.</p>'+
        '<p>단어 '+restoring.cards.length+'개 / 학습 기록 '+restoring.events.length+'건</p>'+
        createButton('confirmRestore','현재 데이터를 백업 내용으로 교체','','remove wide topGap');
    }
  } catch(err) { fail(err); }
});
modal.addEventListener('cancel',e=>{if(!studying){e.preventDefault(); close();}});
$('search').oninput=$('sort').onchange=()=>{if (book) {page=1;renderList();}};
window.addEventListener('hashchange',()=>{selected=-1; if (book) resetView();});
window.addEventListener('storage',e=>{
  if(e.key===KEY || e.key===null) {
    $('alert').textContent='다른 탭에서 단어장이 바뀌었어요. 새로고침해서 다시 열어 주세요.';
    $('alert').hidden=false;
    if(modal.open) fail(Error($('alert').textContent));
  }
});
function refreshDay() {
  if (book && !studying && dateKey()!==lastDay) { lastDay=dateKey(); selected=-1; render(); }
}
setInterval(refreshDay, DATE_CHECK_MS);
window.addEventListener('focus',refreshDay);

async function init() {
  const [modelFile,sampleFile]=await Promise.allSettled([
    loadModel(),
    fetch(new URL('../data/sample_words.csv',import.meta.url)).then(r=>{
      if (!r.ok) throw Error('예시 파일을 찾지 못했어요.');
      return r.text();
    }).then(t=>importPlan(t,[]).items)
  ]);
  if (modelFile.status==='fulfilled') model=modelFile.value;
  else modelError=modelFile.reason.message;
  examples=sampleFile.status==='fulfilled'?sampleFile.value:[];
  if (!examples.length) exampleError='예시 파일을 확인해 주세요.';
  $('hosting').hidden=true;
  try { book=loadBook(); resetView(); }
  catch (err) {
    $('alert').textContent='저장된 단어장을 읽지 못했어요. 브라우저 저장 권한을 확인하거나 데이터 관리에서 백업을 복원해 주세요. '+err.message;
    $('alert').hidden=false;
  }
}
init();
