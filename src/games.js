import {key} from './wordbook.js';
import {missProbability} from './review_planner.js';
import {landscape, star, ghost, pixelHeart, ice} from './game_art.js';

// 게임은 단어장과 학습 이력을 읽기만 한다. 한 판의 답과 점수는 게임 창 안에서만 유지한다.
function shuffle(list) {
  const out=list.slice();
  for(let i=out.length-1;i>0;--i){
    const j=Math.floor(Math.random()*(i+1));
    [out[i],out[j]]=[out[j],out[i]];
  }
  return out;
}

function candidates(book,model,dateKey) {
  const now=Date.now(), today=dateKey(now), last=new Map(), practiced=new Set(), missed=new Set();
  for(const e of book.events) {
    last.set(e.cardId,e);
    if(dateKey(e.at)!==today) continue;
    practiced.add(e.cardId);
    if(e.kind==='quiz' && (!e.firstCorrect || e.usedHint)) missed.add(e.cardId);
  }
  return book.cards.map(c=>{
    const e=last.get(c.id);
    const risk=model && e ? missProbability(model,Math.max(0,(now-c.lastReviewedAt)/1000),c.right,c.wrong) : null;
    return {word:c.word,meaning:c.meaning,today:practiced.has(c.id),risk,
      focus:missed.has(c.id) || (e?.kind==='quiz' && (!e.firstCorrect || e.usedHint)),
      at:e?.at ?? 0};
  }).sort((a,b)=>Number(b.focus)-Number(a.focus) || (b.risk??-1)-(a.risk??-1) || b.at-a.at);
}

// 같은 단어와 뜻이 겹치는 보기는 제외한다. 단어 수가 적을 때만 예시 CSV로 오답 보기를 보충한다.
function alternatives(card,bank,examples) {
  const other=[], seen=new Set([key(card.word)]);
  const parts=s=>key(s).split(/[,;/，、]/).map(x=>x.trim()).filter(Boolean);
  const meanings=new Set(parts(card.meaning));
  for(const pool of [bank,examples]){
    for(const x of shuffle(pool)) {
      const name=key(x.word);
      if(seen.has(name)) continue;
      seen.add(name);
      const senses=parts(x.meaning);
      if(senses.some(v=>meanings.has(v))) continue;
      senses.forEach(v=>meanings.add(v));
      other.push(x);
      if(other.length===2) return other;
    }
  }
  return other;
}

let game=null;
export function closeGame() {
  game?.destroy();
  game=null;
}

export function showGames(root,{book,model,examples,dateKey,esc,icon}) {
  const bank=candidates(book,model,dateKey), today=bank.filter(c=>c.today);
  let mode=today.length?'today':'rank';
  root.innerHTML=`<div class="arcTitle"><div><h1>복습 미니게임</h1>
    <p>게임 점수는 정답률과 다음 복습일에 영향을 주지 않아요.</p></div>
    <div class="seg" role="group" aria-label="출제 범위">
      <button data-pool="today" ${today.length?'':'disabled'}>오늘 학습 ${today.length}</button>
      <button data-pool="rank">맞춤 추천</button>
      <button data-pool="random">무작위</button>
    </div></div>
    <div class="arcGrid">
    <article><div class="arcPicture catch">${landscape('catch',false,true)}</div>
      <div class="arcInfo"><div><h2>Word Catch</h2><span>단어 고르기</span></div>
      <p>7초 안에 뜻에 맞는 별을 잡으세요.<br> 마지막에는 한 단어의 철자를 직접 써 봐요.</p>
      <button class="primary wide" data-play="catch">단어 잡기 시작 ${icon('arrow')}</button></div></article>
    <article><div class="arcPicture defense">${landscape('defense',true,true)}</div>
      <div class="arcInfo"><div><h2>Word Defense</h2><span>철자 쓰기</span></div>
      <p>몬스터가 성에 닿기 전에 영어 단어를 입력하세요.<br> 시간 정지와 힌트를 활용해 보스까지 도전해요.</p>
      <button class="ink wide" data-play="defense">방어 시작 ${icon('arrow')}</button></div></article>
    </div><div class="arcNote" aria-live="polite"></div>`;
  const message=root.querySelector('.arcNote');
  let deck=[], pool=[];
  function select(next) {
    mode=next;
    pool=mode==='today'?today:bank;
    deck=(mode==='random'?shuffle(pool):pool).slice(0,6);
    const focus=deck.filter(c=>c.focus).length;
    for(const b of root.querySelectorAll('[data-pool]')) b.setAttribute('aria-pressed',String(mode===b.dataset.pool));
    for(const b of root.querySelectorAll('[data-play]')) b.disabled=!deck.length;
    if(!bank.length) {
      message.innerHTML=`<div><strong>먼저 단어를 담아 주세요</strong><p>예시 단어를 담거나 직접 추가하면 게임을 시작할 수 있어요.</p></div><a href="#book">내 단어장 열기</a>`;
      return;
    }
    const origin=mode==='today'?'오늘 공부한 '+pool.length+'개':'내 단어장 '+pool.length+'개';
    const method=mode==='random'?'시작할 때마다 무작위로 골라요.':
      (focus?'오답이나 힌트 기록이 있는 '+focus+'개를 우선 포함했어요. ':'')+
      (deck.some(c=>c.risk!==null)?'같은 조건이면 예상 오답 확률이 높은 단어를 골라요.':
        mode==='today'?'최근에 공부한 단어를 우선해요.':'풀이 이력이 쌓이면 예상 오답 확률도 반영해요.');
    message.innerHTML=`<div><strong>${origin} 중 ${deck.length}개로 한 판</strong>
      <p>${method}${bank.length<3 && examples.length?' 단어 잡기 보기에는 예시 단어도 나올 수 있어요.':''}</p></div><a href="#book">내 단어장</a>`;
  }
  select(mode);
  root.onclick=e=>{
    const b=e.target.closest('button');
    if(!b || game) return;
    if(b.dataset.pool) select(b.dataset.pool);
    if(b.dataset.play) {
      if(mode==='random') deck=shuffle(pool).slice(0,6);
      game=openGame(deck,bank,examples,esc);
      game.begin(b.dataset.play);
    }
  };
}

function openGame(deck,bank,examples,esc) {
  const box=document.createElement('dialog');
  box.className='arcGame';
  document.body.append(box);
  box.showModal();
  const find=q=>box.querySelector(q);
  const control=(id,text,style='')=>`<button type="button" data-arc="${id}" class="${style}">${text}</button>`;
  const events=new AbortController();
  const listen=(target,name,fn)=>target?.addEventListener(name,fn,{signal:events.signal});
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  let type, phase, points, streak, lives, hints, freezes, freezeMs, waves, live, logs, waveStart;
  let boss, active, paused, anim, previous, selected, bonus, practice, round, lastType;
  let sound=false, audio;
  function tone(good) {
    if(!sound) return;
    try{
      audio??=new AudioContext();
      if(audio.state==='suspended') audio.resume();
      const o=audio.createOscillator(), v=audio.createGain(), t=audio.currentTime;
      o.type='sine';
      o.frequency.setValueAtTime(good?520:294,t);
      o.frequency.setValueAtTime(good?780:220,t+.09);
      v.gain.setValueAtTime(.055,t);
      v.gain.exponentialRampToValueAtTime(.0001,t+.3);
      o.connect(v).connect(audio.destination);
      o.start(); o.stop(t+.31);
    }catch{}
  }
  function destroy() {
    events.abort();
    cancelAnimationFrame(anim);
    audio?.close();
    box.close();
    box.remove();
  }
  function fit() {
    const h=window.visualViewport?.height ?? innerHeight;
    box.style.setProperty('--vh',Math.floor(h)+'px');
    box.style.top=(window.visualViewport?.offsetTop??0)+'px';
    box.classList.toggle('short',h<520);
  }
  function begin(which,again=null) {
    cancelAnimationFrame(anim);
    lastType=which;
    practice=Boolean(again);
    type=practice?'practice':which;
    const words=shuffle(again || deck);
    points=streak=freezeMs=round=0;
    lives=hints=3; freezes=2;
    logs=[]; live=[]; waves=[]; paused=boss=false;
    const defense=type==='defense';
    if(defense) {
      // 일반전은 처음 두 단어를 한 개씩, 이후 두 단어씩 보여 준다.
      for(let i=0;i<words.length;i+=i<2?1:2) waves.push(words.slice(i,i+(i<2?1:2)));
    } else waves=words.map(c=>[c]);
    box.dataset.mode=type;
    const name=practice?'오답 연습':defense?'Word Defense':'Word Catch';
    box.setAttribute('aria-label',name);
    box.innerHTML=`<div class="arcHud"><b>${name}</b><span class="arcScore"></span>
      ${control('sound',sound?'소리 켬':'소리 끔')}${control('pause','일시 정지')}</div>
      <section class="arcStage ${defense?'defense':'catch'}">
        ${landscape('play',defense)}
        <div class="arcBoard"></div>
      </section><div class="arcOverlay" hidden></div>`;
    box.scrollTop=0;
    fit();
    advance();
  }
  function stats() {
    const score=find('.arcScore');
    score.innerHTML=practice?'점수 미반영':
      (type==='defense'?`<span aria-label="체력 ${lives}칸" class="arcHearts">${pixelHeart.repeat(lives)}</span>`:'')+
      (streak>=2?`<i>${streak}연속</i>`:'')+'★ '+points+'점';
  }
  function mistakes() {
    return [...new Set(logs.filter(l=>!l.correct || l.hint || l.errors).map(l=>l.card))];
  }
  function advance() {
    cancelAnimationFrame(anim);
    if(!lives) return finish();
    if(!waves.length) {
      if(boss || practice) return finish();
      boss=true;
      const missed=mistakes();
      const most=deck.slice().sort((a,b)=>(b.risk??-1)-(a.risk??-1))[0];
      const bosses=missed.length?missed.slice(0,type==='catch'?1:3):[most];
      bonus=Math.floor(200/bosses.length);
      waves=bosses.map(c=>[c]);
      round=0;
    }
    round++; freezeMs=0;
    waveStart=logs.length;
    const current=waves.shift();
    const spelling=practice || boss || type==='defense';
    const targets=spelling?[]:alternatives(current[0],bank,examples);
    const choose=targets.length>0;
    const battle=type==='defense';
    const stage=find('.arcStage');
    stage.classList.toggle('royal',boss);
    stage.dataset.kind=choose?'pick':battle?'battle':'spell';
    const order=round+' / '+(round+waves.length);
    const label=boss?'보스전   '+order:battle?'웨이브   '+order:'문제   '+order;
    live=current.map((card,i)=>{
      const seconds=choose?7:battle?(boss?12:i?19:14)+Math.max(0,card.word.length-10)*.6:0;
      // 뜻이 완전히 같은 단어가 여럿이면 철자 문제에 구별할 수 있는 단서를 붙인다.
      const others=bank.filter(c=>c!==card && key(c.meaning)===key(card.meaning));
      let prompt=card.meaning;
      if(spelling && others.length) {
        const letters=Array.from(card.word);
        let n=1;
        while(n<letters.length-1 && others.some(c=>key(c.word).startsWith(key(letters.slice(0,n).join(''))))) n++;
        prompt+=' ('+letters.slice(0,n).join('')+'…, '+letters.length+'자)';
      }
      return {card,prompt,hint:false,errors:0,ms:seconds*1000,remaining:seconds*1000,i};
    });
    active=live[0]; selected=shuffle([active.card,...targets]);
    phase='play'; stats();
    const title=`<div class="arcCaption">${label}<span class="arcTime"></span></div>`;
    const spellForm=`<form class="arcForm" autocomplete="off">
      <div class="arcMsg" role="status"></div><div class="arcInput">
      <input aria-label="영어 단어" autocomplete="off" autocapitalize="none" spellcheck="false" autocorrect="off" lang="en" maxlength="100" enterkeyhint="send" placeholder="영어 단어 입력" required>
      <button class="arcGold">확인</button></div>
      <div class="arcTools">${battle?control('freeze',ice+'시간 정지 '+freezes)+control('hint','힌트 '+hints):''}
      ${control('skip','모르겠어요')}</div></form>`;
    let content;
    if(choose) {
      content=`<h2>${esc(active.prompt)}</h2>
        <div class="arcField"><div class="stars">${selected.map((w,i)=>control('pick'+i,star+
          `<strong lang="en">${esc(w.word)}</strong><small>${i+1}</small>`,'starChoice')).join('')}</div></div>
        <p class="arcTip">뜻에 맞는 단어를 누르거나 숫자 ${selected.map((_,i)=>i+1).join(', ')}을 입력하세요.</p>`;
    } else if(battle) {
      content=`<div class="arcRoad">${live.map(x=>`<div class="lane" data-lane="${x.i}">
        ${control('enemy'+x.i,`<span>${esc(x.prompt)}</span>${ghost(boss?3:(round+x.i)%3)}`,'enemy')}
        </div>`).join('')}</div>${spellForm}`;
    } else {
      content=`<div class="spellBoss">${ghost(boss?3:0)}<h2>${esc(active.prompt)}</h2></div>${spellForm}`;
    }
    find('.arcBoard').innerHTML=title+content;
    if(choose) {
      const row=find('.stars');
      row.parentElement.style.minHeight=row.offsetHeight+'px';
      find('.starChoice').focus({preventScroll:true});
    }
    else {
      focusTarget(active);
      message(current.length===2?'아는 단어부터 입력하세요. 힌트는 선택한 몬스터에 적용돼요.':
        battle?'성에 닿기 전에 영어로 입력하세요.':'시간 제한 없이 철자를 입력하세요.');
    }
    draw();
    startClock();
  }
  function focusInput() { find('input')?.focus({preventScroll:true}); }
  function focusTarget(x) {
    active=x;
    for(const el of box.querySelectorAll('.enemy')) el.setAttribute('aria-pressed',String(el.dataset.arc==='enemy'+x.i));
    const hint=find('[data-arc=hint]');
    if(hint) {
      hint.disabled=!hints || x.hint;
      hint.textContent='힌트 '+hints;
      find('[data-arc=freeze]').disabled=!freezes || freezeMs>0;
    }
    focusInput();
  }
  function message(msg) { find('.arcMsg').textContent=msg; }
  function draw() {
    const t=find('.arcTime');
    t.textContent=!active.ms?'시간 제한 없음':
      (freezeMs>0?'시간 정지 '+(freezeMs/1000).toFixed(1): (active.remaining/1000).toFixed(1))+'초';
    const stars=find('.stars');
    if(stars) {
      const path=Math.max(0,stars.parentElement.clientHeight-stars.offsetHeight);
      stars.style.transform='translateY('+path*(reduced ? 0.4 : 1-active.remaining/active.ms)+'px)';
    }
    if(type!=='defense') return;
    const freeze=find('[data-arc=freeze]');
    freeze.disabled=!freezes || freezeMs>0;
    find('.arcStage').classList.toggle('frozen',freezeMs>0);
    for(const x of live) {
      const sprite=find('[data-arc=enemy'+x.i+']');
      sprite.style.left=(100*(x.remaining/x.ms))+'%';
    }
  }
  function update(now) {
    const delta=Math.max(0,now-previous);
    previous=now;
    const dt=Math.max(0,delta-freezeMs);
    freezeMs=Math.max(0,freezeMs-delta);
    for(const x of live) x.remaining=Math.max(0,x.remaining-dt);
    draw();
    const late=live.find(x=>x.ms && x.remaining<=0);
    if(late) { resolve(late,false,'시간 초과'); return false; }
    return true;
  }
  function startClock() {
    cancelAnimationFrame(anim);
    if(!active.ms || phase!=='play') return;
    previous=performance.now();
    function tick() {
      if(!paused && phase==='play' && update(performance.now())) anim=requestAnimationFrame(tick);
    }
    anim=requestAnimationFrame(tick);
  }
  function answer(value) {
    const match=live.find(x=>key(x.card.word)===key(value));
    if(match) return resolve(match,true,'정답');
    if(type!=='defense') return resolve(active,false,'오답');
    active.errors++;
    tone(false);
    message('철자를 다시 확인해 보세요. 시간이 남으면 다시 쓸 수 있어요.');
    find('input').select();
  }
  function resolve(x,correct,status) {
    cancelAnimationFrame(anim);
    const clean=correct && !x.errors && !x.hint;
    streak=clean?streak+1:0;
    const base=boss ? (!waves.length ? 200-bonus*(round-1) : bonus) : 100;
    const gain=practice || !correct?0:clean?base+Math.min(4,streak-1)*10:Math.round(base/2);
    points+=gain;
    if(type==='defense' && !correct) lives--;
    logs.push({...x,correct,status,boss,gain});
    tone(correct);
    live=live.filter(item=>item!==x);
    stats();
    if(live.length && lives) {
      find('[data-lane="'+x.i+'"]').replaceChildren();
      find('input').value='';
      focusTarget(live[0]);
      message((correct?'정답! +'+gain+'점':'정답은 '+x.card.word)+'   /   한 단어 더!');
      draw(); startClock();
      return;
    }
    phase='feedback';
    const latest=logs.slice(waveStart);
    const rows=latest.map(l=>`<div class="solved"><b>${esc(l.card.word)}</b><span>${esc(l.card.meaning)}</span>
      <small class="${l.correct?'ok':'miss'}">${l.status}${l.gain?' +'+l.gain+'점':''}${l.hint?' (힌트)':''}</small></div>`).join('');
    const next=!lives || (!waves.length && (boss || practice))?'결과 보기':
      !waves.length?'보스전 시작':'계속하기';
    panel(rows+control('next',next,'arcGold'));
  }
  function panel(html) {
    find('.arcStage').classList.remove('frozen');
    find('.arcStage').dataset.kind='feedback';
    find('.arcBoard').innerHTML=`<div class="arcPanel">${html}</div>`;
    find('.arcBoard').scrollTop=0;
    find('.arcGold')?.focus({preventScroll:true});
  }
  function finish() {
    cancelAnimationFrame(anim);
    phase='end';
    find('[data-arc=pause]').textContent='닫기';
    const retry=mistakes();
    const n=logs.filter(l=>l.correct).length;
    const rows=logs.map(l=>`<li><div>${l.boss?'<small>보스 </small>':''}<b>${esc(l.card.word)}</b>
      <p>${esc(l.card.meaning)}</p></div><span class="${l.correct?'ok':'miss'}">${l.status}
      ${l.hint?' 힌트':''}${l.errors?' 재입력 '+l.errors+'회':''}${practice?'':' +'+l.gain+'점'}</span></li>`).join('');
    const title=practice?'오답 연습 완료':!lives?'다시 도전해 보세요!':'게임 완료!';
    const other=lastType==='catch'?'Word Defense':'Word Catch';
    panel(`<h2>${title}</h2><p class="scoreText">${n} / ${logs.length} 정답${practice?'':'　★ '+points+'점'}</p>
      <p>${!lives?'체력을 모두 사용했어요. 푼 문제만 집계해요.':'학습 기록과 다음 복습일은 그대로예요.'}</p>
      <ul class="gameLog">${rows}</ul><div class="arcActions">
      ${retry.length?control('retry','오답과 힌트 단어 다시 쓰기 ('+retry.length+'개)','arcGold'):''}
      ${control('other','같은 '+deck.length+'개로 '+other,retry.length?'':'arcGold')}
      ${control('again','다시 도전')}${control('exit','게임 목록으로')}</div>`);
  }
  function pause() {
    if(paused || phase==='end') return;
    paused=true;
    cancelAnimationFrame(anim);
    const overlay=find('.arcOverlay');
    overlay.innerHTML=`<div class="arcPanel"><h2>일시 정지</h2><p>나가면 이번 판의 점수가 사라져요.</p>
      ${control('resume','계속하기','arcGold')}${control('exit','게임 목록으로')}</div>`;
    overlay.hidden=false;
    find('.arcStage').inert=find('.arcHud').inert=true;
    find('[data-arc=resume]').focus({preventScroll:true});
  }
  function resume() {
    paused=false;
    find('.arcOverlay').hidden=true;
    find('.arcStage').inert=find('.arcHud').inert=false;
    (find('input') || find('.starChoice') || find('.arcGold'))?.focus({preventScroll:true});
    startClock();
  }
  function valid() {
    return !paused && phase==='play' && (!active.ms || update(performance.now()));
  }
  box.onclick=e=>{
    const el=e.target.closest('[data-arc]');
    if(!el) return;
    const id=el.dataset.arc;
    if(id==='exit') return closeGame();
    if(paused) { if(id==='resume') resume(); return; }
    if(id==='pause') return phase==='end'?closeGame():pause();
    if(id==='sound') {
      sound=!sound;
      el.textContent=sound?'소리 켬':'소리 끔';
      tone(true); return;
    }
    if(phase==='end') {
      if(id==='retry') begin(lastType,mistakes());
      if(id==='again') begin(lastType);
      if(id==='other') begin(lastType==='catch'?'defense':'catch');
      return;
    }
    if(id==='next' && phase==='feedback') return advance();
    if(!valid()) return;
    if(id.startsWith('pick')) return answer(selected[+id.slice(-1)].word);
    if(id.startsWith('enemy')) return focusTarget(live.find(x=>x.i===+id.slice(-1)));
    if(id==='skip') return resolve(active,false,'건너뜀');
    if(id==='freeze' && freezes>0 && !freezeMs) {
      freezeMs=5000;
      freezes--;
      el.innerHTML=ice+'시간 정지 '+freezes;
      draw(); focusInput();
    }
    if(id==='hint' && hints && !active.hint) {
      active.hint=true;
      hints--;
      const {word}=active.card;
      const text=Array.from(word)[0]+'… ('+Array.from(word).length+'자)';
      const label=find('[data-arc=enemy'+active.i+'] span');
      label.textContent=active.card.meaning+' / '+text;
      focusTarget(active);
      message('첫 글자와 글자 수   '+text);
    }
  };
  box.onsubmit=e=>{
    e.preventDefault();
    const input=find('input');
    if(input?.value.trim() && valid()) answer(input.value);
  };
  box.oncancel=e=>{
    e.preventDefault();
    if(phase==='end') closeGame();
    else if(paused) resume();
    else pause();
  };
  listen(box,'keydown',e=>{
    if(e.isComposing || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.target.matches('input')) return;
    if(/^[123]$/.test(e.key) && find('.starChoice') && selected[+e.key-1] && valid()) {
      e.preventDefault();
      answer(selected[+e.key-1].word);
    }
  });
  listen(document,'visibilitychange',()=>{if(document.hidden) pause();});
  listen(window.visualViewport,'resize',fit);
  listen(window.visualViewport,'scroll',fit);
  listen(window,'resize',fit);
  return {begin,destroy};
}
