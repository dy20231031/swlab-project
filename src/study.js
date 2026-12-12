import {planSession} from './review_planner.js';

// 학습 기록은 한 단어를 완료할 때마다 저장한다. 시간 만료나 중단 시 미완료 단어는 유지한다.
export function startStudy({modal, model, minutes, id, icon, esc, dayLabel, getBook, record, done}) {
  const start = Date.now();
  const end = start + minutes * 60000;
  const completed = [];
  let current, issuedAt, timer, phase, usedHint, goal, message, initial;
  const button = (name,text,style='') =>
    '<button type="button" data-study="'+name+'" class="'+style+'">'+text+'</button>';
  const remaining = () => Math.max(0, Math.ceil((end-Date.now())/1000));
  const clock = () => Math.floor(remaining()/60)+':'+String(remaining()%60).padStart(2,'0');
  function leave() {
    clearInterval(timer);
    modal.onclick=modal.onsubmit=modal.oncancel=null;
    done();
  }
  function draw(title,html) {
    const summary = phase==='summary';
    const exit = summary ? '' : button('stop','마치기','plain small');
    modal.innerHTML='<div class="modalHead row between"><h2 id="modalTitle">'+title+'</h2>'+
      '<div class="row">'+(!summary && !id?'<b id="timer">'+clock()+'</b>':'')+exit+'</div></div>'+
      '<div class="dialogBody"><div id="dialogError" class="error" hidden role="alert"></div>'+html+'</div>';
    if(!modal.open) modal.showModal();
    modal.scrollTop=0;
    modal.querySelector('[autofocus]')?.focus();
  }
  function summary(reason) {
    clearInterval(timer);
    phase='summary';
    const learned=completed.filter(e=>e.kind==='learn').length;
    const correct=completed.filter(e=>e.firstCorrect).length;
    const wrong=completed.length-learned-correct;
    draw('학습 요약','<div class="featureWord"><strong>'+completed.length+'개 완료</strong>'+reason+'</div>'+
      '<div class="stats"><span>새로 익힘<b>'+learned+'개</b></span><span>정답<b>'+correct+'개</b></span><span>오답<b>'+wrong+'개</b></span></div>'+
      (completed.length ? '<h3>다음 복습</h3><ul class="events">'+completed.map(e=>
        '<li class="row between"><span><b>'+esc(e.word)+'</b> '+(e.kind==='learn'?'첫 학습':e.firstCorrect?'정답':'오답')+
        (e.usedHint?' (힌트)':'')+'</span><span>'+dayLabel(e.dueDate)+'</span></li>').join('')+'</ul>':'')+
      button('close','확인','primary wide topGap'));
  }
  function currentPlan(now) {
    // 화면 타이머와 같은 초 단위를 사용한다. 렌더링에 걸린 몇 ms로 목표가 줄지 않게 한다.
    const elapsed = Math.floor((now-start)/1000)*1000;
    return planSession(model,getBook().cards,{
      minutes, startedAt:now-elapsed, now, completedIds:completed.map(e=>e.cardId)
    });
  }
  function advance() {
    const now=Date.now();
    if (!id && now>=end) return summary('시간이 끝났어요. 못 푼 단어는 그대로 남아 있어요.');
    const {cards}=getBook();
    let item;
    if (id) {
      current=cards.find(c=>c.id===id);
      goal=1;
    } else {
      const plan=currentPlan(now);
      item=plan.queue[0];
      if(!item) return summary('남은 분량은 다음 학습에서 이어갈 수 있어요.');
      goal=completed.length < 3 && initial ? initial : plan.total;
      current=cards.find(c=>c.id===item.id);
    }
    initial??=goal;
    issuedAt=now; usedHint=false;
    const learn=!current.dueDate;
    phase=learn?'learn':'quiz';
    const note=id?'단어장 개별 학습':learn?'처음 만나는 단어예요. 뜻을 익히고 내일 다시 풀어요.':
      item.p===null?'처음 익힌 단어의 첫 복습이에요.':'예상 오답 확률 '+(item.p*100).toFixed(1)+'%';
    const question=learn?
      '<div class="featureWord"><strong lang="en">'+esc(current.word)+'</strong>'+esc(current.meaning)+'</div>'+
      button('learn','익혔어요 '+icon('check'),'primary wide'):
      '<div class="featureWord"><strong>'+esc(current.meaning)+'</strong>영어로 입력해 보세요.</div>'+
      '<form id="quiz"><input id="answer" aria-label="영어 답" placeholder="영어 단어" required autofocus lang="en" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="100">'+
      '<div class="row between quizOptions">'+button('hint',icon('bulb')+'힌트','plain small')+button('skip','모르겠어요','plain small')+'</div>'+
      '<button class="primary wide">정답 확인</button></form>';
    draw(learn?'새 단어 익히기':'단어 복습','<div class="row between"><b>'+(completed.length+1)+' / '+goal+'</b>'+
      (goal!==initial?'<small>풀이 속도에 맞춰 '+initial+'개에서 '+goal+'개로 조정</small>':'')+
      '</div><progress value="'+completed.length+'" max="'+goal+'"></progress><p class="sub">'+note+'</p>'+question);
  }
  function submit(answer='') {
    if(!['learn','quiz'].includes(phase)) return;
    if(!id && Date.now()>=end) return summary('시간이 끝났어요. 미완료 단어는 그대로 남겼어요.');
    const attempt={kind:phase, answer, usedHint, startedAt:issuedAt};
    const now=Date.now();
    record(current.id,attempt,now);
    const event=getBook().events.at(-1);
    completed.push(event);
    phase='result';
    const title=event.kind==='learn'?'단어를 익혔어요':event.firstCorrect?'정답이에요!':'정답을 확인해 보세요';
    message={new:'처음 익힌 단어예요.',wrong:'틀린 단어는 내일 다시 풀어요.',hint:'힌트를 사용해 내일 한 번 더 풀어요.',
      threshold:'예상 오답 확률이 10%에 도달하는 첫날이에요.',limit:'14일 안에 10%에 도달하지 않아 14일 뒤에 다시 봐요.'}[event.reason];
    let more=false;
    if(!id && now<end) {
      more=currentPlan(now).extra>0;
    }
    const reveal='<div class="featureWord"><strong lang="en">'+esc(current.word)+'</strong>'+esc(current.meaning)+'</div>';
    draw(title,reveal+(event.kind==='quiz'?'<p>내 답 <b>'+esc(event.answer||'무응답')+'</b>'+(usedHint?' (힌트 사용)':'')+'</p>':'')+
      '<div class="notice"><b>다음 복습　'+dayLabel(event.dueDate)+'</b><br>'+message+'</div>'+
      button(id?'close':more?'next':'summary',id?'확인':more?'다음 단어 '+icon('arrow'):'학습 결과 보기','primary wide topGap'));
  }
  function guarded(fn) {
    try { fn(); }
    catch (e) {
      const alert=modal.querySelector('#dialogError');
      if(!alert) {leave(); throw e;}
      alert.textContent=e.message;
      alert.hidden=false;
    }
  }
  function stop() {
    if (phase==='summary' || !completed.length || id) leave();
    else summary('완료한 단어의 기록을 저장했어요.');
  }
  modal.onclick=e=>guarded(()=>{
    const target=e.target.closest('[data-study]');
    if(!target) return;
    switch(target.dataset.study) {
      case 'close': leave(); break;
      case 'stop': stop(); break;
      case 'learn': case 'skip': submit(); break;
      case 'hint':
        usedHint=true;
        target.textContent=current.word.slice(0,1)+'… ('+current.word.length+'자)';
        target.disabled=true;
        modal.querySelector('#answer').focus();
        break;
      case 'next': advance(); break;
      case 'summary': summary('완료한 단어의 기록을 저장했어요.'); break;
    }
  });
  modal.onsubmit=e=>{
    e.preventDefault();
    const field=modal.querySelector('#answer');
    if(field && field.value.trim()) guarded(()=>submit(field.value));
  };
  modal.oncancel=e=>{e.preventDefault();stop();};
  advance();
  if(!id && phase!=='summary') timer=setInterval(()=>{
    const el=modal.querySelector('#timer');
    if(el) el.textContent=clock();
    if(Date.now()>=end) summary('학습 시간이 끝났어요. 못 푼 단어는 그대로 남겼어요.');
  },500);
}
