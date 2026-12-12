import {planSession, missProbability} from './review_planner.js';
import {key} from './wordbook.js';
import {summarize, missedWords, metrics, secondsLabel} from './study_report.js';

function since(seconds) {
  if (seconds < 60) return '방금';
  if (seconds < 3600) return Math.floor(seconds/60)+'분 전';
  if (seconds < 86400) return Math.floor(seconds/3600)+'시간 전';
  return Math.floor(seconds/86400)+'일 전';
}

// 점수를 계산하기 전에는 답이나 과거에 입력한 철자를 보여 주지 않는다.
function explain(model,card,item,now,manual) {
  if (!card.dueDate) {
    return ['새 단어',manual?'직접 고른 단어예요. 뜻을 익히면 내일 다시 만나요.':
      '지금 풀 복습 문제가 없어 새 단어를 골랐어요. 첫 복습은 내일이에요.'];
  }
  const seconds=Math.max(0,(now-card.lastReviewedAt)/1000);
  const p=manual ? missProbability(model,seconds,card.right,card.wrong) : item.p;
  const when=seconds<60?'방금':since(seconds)+'에';
  if (p===null) return ['첫 복습',when+' 익힌 단어예요. 첫 답을 받은 뒤부터 오답 확률을 계산해요.'];
  const history=when+' 학습했고 지금까지 '+card.right+'번 맞히고 '+card.wrong+'번 틀렸어요.';
  const source=manual?'직접 고른 단어예요.':'남은 복습 단어 중 오답 확률이 가장 높아요.';
  return ['예상 오답 확률 '+(p*100).toFixed(1)+'%',history+' '+source];
}

const scheduleText={
  new:'처음 익힌 단어는 다음 날 다시 봐요.',
  wrong:'틀린 단어는 다음 날 다시 풀어요.',
  hint:'힌트를 사용한 단어는 다음 날 혼자 다시 풀어요.',
  threshold:'예상 오답 확률이 처음으로 10% 이상이 되는 날이에요.',
  limit:'14일 동안 예상 오답 확률이 10% 미만이어서 14일 뒤에 다시 봐요.'
};

export function startStudy({modal,model,minutes,id,icon,esc,dayLabel,getBook,record,done,practice=null}) {
  const start=Date.now(), end=start+minutes*60000;
  const completed=[];
  let current, issuedAt, phase, usedHint, goal=1, initial, timer;
  let drill=practice, answers=[], summaryMessage='', summarySeconds=0;
  const timed=()=>!id && !drill;
  // 이미 열린 문제는 종료 시각에 제출해도 인정한다. 새 문제는 시간이 남아야 낸다.
  const pastDeadline = now => timed() && now > end;
  const button=(action,text,style='')=>
    '<button type="button" data-study="'+action+'" class="'+style+'">'+text+'</button>';
  const clock=s=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
  const remaining=(now=Date.now())=>Math.max(0,Math.ceil((end-now)/1000));
  const count=()=>drill ? answers.length : completed.length;
  const elapsed=now=>Math.max(0,Math.floor((now-start)/1000));

  function leave() {
    clearInterval(timer);
    modal.onclick=modal.onsubmit=modal.oncancel=null;
    modal.classList.remove('studyWindow');
    done();
  }
  function draw(title,html) {
    const finished=phase==='summary' || phase==='drillDone';
    const exit=finished?'':button('stop','마치기','plain small');
    const timerUI=timed() && !finished ? '<span class="countdown">'+icon('clock')+
      '<b id="timer" aria-label="남은 시간">'+clock(remaining())+'</b></span>':'';
    modal.classList.add('studyWindow');
    modal.innerHTML='<div class="modalHead row between"><h2 id="modalTitle">'+title+'</h2>'+
      '<div class="row">'+timerUI+exit+'</div></div><div class="dialogBody">'+
      '<div id="dialogError" class="error" hidden role="alert"></div>'+html+'</div>';
    if(!modal.open) modal.showModal();
    modal.scrollTop=0;
    const target=modal.querySelector('[autofocus]') || modal.querySelector('.primary');
    target?.focus({preventScroll:true});
  }

  // 목표량은 문제를 채점하거나 다음 문제를 열 때 갱신한다. 시간은 결과 확인 중에도 흐른다.
  function plan(now) {
    const result=planSession(model,getBook().cards,{
      minutes, startedAt:now-elapsed(now)*1000, now, completedIds:completed.map(e=>e.cardId)
    });
    initial??=result.total;
    goal=completed.length<3 ? initial : result.total;
    return result;
  }
  function progress() {
    if(id && !drill) return '';
    const n=count(), target=drill ? drill.length : goal;
    const left=Math.max(0,target-n);
    let text='';
    if(drill) text='연습 결과는 정답률과 복습일에 반영되지 않아요.';
    else if(n<3) text='한 단어에 30초로 시작해요. 3개를 마치면 속도에 맞춰 조정해요.';
    else {
      const speed=elapsed(Date.now())/n;
      text=(goal===initial?'처음 목표 유지':'목표 '+initial+'개 → '+goal+'개')+
        (speed>0?' / 결과 확인 포함 한 단어에 '+secondsLabel(speed):'');
    }
    return '<div class="studyProgress"><div class="row between"><b>'+n+' / '+target+'개 완료</b>'+
      '<span>남은 단어 '+left+'개</span></div><progress aria-label="학습 진행률" value="'+n+
      '" max="'+Math.max(1,target)+'"></progress><p class="sub">'+text+'</p></div>';
  }

  function advance() {
    const now=Date.now();
    if (timed() && now>=end) return expire();
    let item;
    if (drill) {
      current=drill[answers.length];
      if(!current) return drillDone();
    } else {
      if(!id) {
        item=plan(now).queue[0];
        if(!item) return summary('남은 시간에 맞는 학습을 마쳤어요.');
      }
      current=getBook().cards.find(c=>c.id===(id || item.id));
      if(!current) throw Error('선택한 단어를 찾을 수 없어요.');
    }
    issuedAt=now;
    usedHint=false;
    const learn=!drill && !current.dueDate;
    phase=learn?'learn':'quiz';
    let reason='';
    if (!drill) {
      const [heading,copy]=explain(model,current,item,now,Boolean(id));
      reason='<div class="recommendation">'+icon('bulb')+'<div><b>'+heading+'</b><p>'+copy+'</p></div></div>';
    }
    const prompt=learn?
      '<div class="featureWord"><strong lang="en">'+esc(current.word)+'</strong>'+esc(current.meaning)+'</div>'+
      button('learn','익혔어요 '+icon('check'),'primary wide'):
      '<div class="featureWord"><strong>'+esc(current.meaning)+'</strong>영어로 입력해 보세요.</div>'+
      '<form id="quiz"><input id="answer" aria-label="영어 답" placeholder="영어 단어" required autofocus lang="en" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="100">'+
      '<div class="row between quizOptions">'+button('hint',icon('bulb')+'힌트','plain small')+button('skip','모르겠어요','plain small')+'</div>'+
      '<button class="primary wide">정답 확인</button></form>';
    draw(drill?'오답 연습':learn?'새 단어 익히기':'단어 복습',progress()+reason+prompt);
  }

  function submit(answer='') {
    if (!['learn','quiz'].includes(phase)) return;
    const now=Date.now();
    if (pastDeadline(now)) return expire();
    let event,more;
    if (drill) {
      // 오답 연습은 메모리에서만 채점하고 원래 복습 이력을 변경하지 않는다.
      event={...current,answer,firstCorrect:key(current.word)===key(answer),usedHint,durationMs:now-issuedAt};
      answers.push(event);
      more=answers.length<drill.length;
    } else {
      record(current.id,{kind:phase,answer,usedHint,startedAt:issuedAt},now);
      event=getBook().events.at(-1);
      completed.push(event);
    }
    phase='result';
    if (!drill && !id) more=plan(now).extra>0;
    const learn=event.kind==='learn';
    const title=learn?'단어를 익혔어요':event.firstCorrect?'정답이에요!':'정답을 확인해 보세요';
    const reveal='<div class="featureWord"><strong lang="en">'+esc(current.word)+'</strong>'+esc(current.meaning)+'</div>';
    const answerLine=learn?'':'<div class="answerLine '+(event.firstCorrect?'':'wrongAnswer')+'">'+
      '<div>내 답　<b>'+esc(event.answer||'무응답')+'</b>'+(usedHint?' (힌트)':'')+'</div>'+
      '<span>'+secondsLabel(event.durationMs/1000)+'</span></div>';
    const due=drill?'':'<div class="notice"><b>다음 복습　'+dayLabel(event.dueDate)+
      '</b><br>'+scheduleText[event.reason]+'</div>';
    const action=id?'close':more?'next':drill?'drillDone':'summary';
    const caption=id?'확인':more?'다음 단어 '+icon('arrow'):drill?'연습 결과 보기':'학습 결과 보기';
    draw(title,progress()+reveal+answerLine+due+button(action,caption,'primary wide topGap'));
  }

  function reviewList(items,withSchedule) {
    return '<ul class="events resultsList">'+items.map(e=>{
      const missed=e.kind==='quiz' && !e.firstCorrect;
      const result=e.kind==='learn'?'첫 학습':missed?'오답':'정답';
      const answer=missed?'<p class="missedAnswer">내 답　'+esc(e.answer || '무응답')+'</p>':'';
      return '<li><div><strong lang="en">'+esc(e.word)+'</strong><p>'+esc(e.meaning)+'</p>'+answer+'</div>'+
        '<div><span class="pill '+(missed?'miss':e.kind==='learn'?'learn':'hit')+'">'+result+'</span>'+
        (e.usedHint?' <small>힌트</small>':'')+(withSchedule?'<p>'+dayLabel(e.dueDate)+' 복습</p>':'')+'</div></li>';
    }).join('')+'</ul>';
  }
  function summary(message) {
    clearInterval(timer);
    if (message!==undefined) {
      summaryMessage=message;
      summarySeconds=Math.min(minutes*60,elapsed(Date.now()));
    }
    phase='summary';
    const s=summarize(completed);
    const others=completed.filter(e=>e.kind==='learn' || e.firstCorrect);
    const left=Math.max(0,goal-completed.length);
    const header='<div class="finishTitle"><span>공부 시간 '+clock(summarySeconds)+
      ' / 처음 목표 '+initial+'개</span><strong>'+completed.length+'개 완료</strong>'+
      '<p>'+summaryMessage+(left?' 마지막 목표에서 '+left+'개 남았어요.':'')+'</p></div>';
    const detail=completed.length?metrics(completed)+'<p class="sub metricNote">'+
      (s.count?'퀴즈 '+s.count+'회 중 정답 '+s.correct+'회, 오답 '+s.wrong.length+'회예요. 힌트를 사용한 첫 답도 포함해요.':
      '새 단어를 익힌 기록은 복습 정답률과 평균 풀이 시간에서 제외해요.')+'</p>':'';
    const misses=s.wrong.length?'<h3>틀린 단어 '+s.wrong.length+'개</h3>'+reviewList(s.wrong,true)+
      button('retry','오답만 다시 풀기 '+icon('arrow'),'ink wide')+
      '<p class="sub metricNote">연습해도 이번 성적과 다음 복습일은 그대로예요.</p>':'';
    const dates=others.length?'<h3>'+(misses?'다른 단어의 복습일':'다음 복습')+'</h3>'+reviewList(others,true):'';
    const games=completed.length ? button('games',icon('game')+'오늘의 단어로 미니게임','wide topGap') : '';
    draw('학습 요약',header+detail+misses+games+dates+button('close','확인','primary wide topGap'));
  }
  function drillDone() {
    phase='drillDone';
    const s=summarize(answers);
    draw('오답 연습 결과','<div class="finishTitle"><span>연습한 단어 '+answers.length+'개</span><strong>'+
      s.correct+'개 정답</strong><p>기존 학습 기록과 복습일을 유지했어요.</p></div>'+
      (s.wrong.length?'<h3>다시 확인할 단어</h3>'+reviewList(s.wrong,false):'')+
      button(practice?'close':'back',practice?'확인':'학습 요약으로','primary wide topGap'));
  }
  function expire() {
    summary(phase==='result' ? '방금 마친 단어까지 저장했어요.' :
      '시간이 끝났어요. 미완료 단어는 기록하지 않았어요.');
  }
  function stop() {
    if (drill && !practice) { drill=null; return summary(); }
    if (phase==='summary' || !completed.length || id) leave();
    else summary('지금까지 마친 단어를 저장했어요.');
  }
  function guarded(fn) {
    try { fn(); }
    catch (e) {
      const alert=modal.querySelector('#dialogError');
      if(!alert) { leave(); throw e; }
      alert.textContent=e.message;
      alert.hidden=false;
    }
  }
  modal.onclick=e=>guarded(()=>{
    const target=e.target.closest('[data-study]');
    if(!target) return;
    switch(target.dataset.study) {
      case 'close': leave(); break;
      case 'games': leave(); location.hash='games'; break;
      case 'stop': case 'back': stop(); break;
      case 'learn': case 'skip': submit(); break;
      case 'hint':
        usedHint=true;
        target.textContent=current.word.slice(0,1)+'… ('+current.word.length+'자)';
        target.disabled=true;
        modal.querySelector('#answer').focus();
        break;
      case 'next': advance(); break;
      case 'summary': summary('완료한 단어를 저장했어요.'); break;
      case 'retry': drill=missedWords(completed); answers=[]; advance(); break;
      case 'drillDone': drillDone(); break;
    }
  });
  modal.onsubmit=e=>{
    e.preventDefault();
    const field=modal.querySelector('#answer');
    if(field && field.value.trim()) guarded(()=>submit(field.value));
  };
  modal.oncancel=e=>{e.preventDefault();stop();};
  advance();
  if(timed() && phase!=='summary') timer=setInterval(()=>{
    const now=Date.now();
    if (pastDeadline(now)) return expire();
    const el=modal.querySelector('#timer');
    if(el) {
      const secondsLeft=remaining(now);
      el.textContent=clock(secondsLeft);
      el.parentElement.classList.toggle('ending',secondsLeft<=30);
    }
  },250);
}
