// Memory Fit 미니게임의 배경과 캐릭터. 외부 이미지 요청 없이 그린다.
export const star='<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M18 3Q20-1 23 4L27 12 36 14Q41 15 37 19L30 26 31 35Q31 39 27 37L20 33 11 37Q7 39 8 34L9 26 2 19Q-1 15 4 14L13 12Z" fill="#ffdc63" stroke="#fff3b1" stroke-width="2"/><path d="M15 18v3m10-3v3" stroke="#5e4753" stroke-width="3" stroke-linecap="round"/></svg>';
const scenery=`<svg class="moon" viewBox="0 0 90 95" aria-hidden="true"><path d="M75 72A40 40 0 0 1 36 6A43 43 0 1 0 75 72" fill="#fff0bf"/><path d="m65 16 3 10 9 3-9 2-3 11-3-11-9-2 9-3Z" fill="#ffeea1"/></svg>
<svg class="land" aria-hidden="true" viewBox="0 0 1000 650" preserveAspectRatio="none">
<defs>
<linearGradient id="water" x2="0" y2="1"><stop stop-color="#8d81da"/><stop offset="1" stop-color="#313d8b"/></linearGradient>
<linearGradient id="mt" x2=".2" y2="1"><stop stop-color="#5359ab"/><stop offset="1" stop-color="#353879"/></linearGradient>
<g id="pine"><path d="M-1 0V-12H-15L-6-25H-12L-5-37H-9L0-58L9-37H5L12-25H6L15-12H1V0Z"/></g>
</defs>
<path fill="#b091c9" d="M0 470 89 412 211 503 314 429 348 455 393 438 445 491 612 421 661 463 735 426 824 480 965 390 1000 439V650H0Z"/>
<path fill="url(#mt)" d="m0 420 78 66 98-47 82 65 127-40 90 64 49-46 32 26 76-49 89 34 52-46 48 21 97-69 82 65V650H0Z"/>
<path fill="#282f75" d="M0 473Q165 474 250 528Q317 499 380 539L461 559Q615 531 676 508Q787 480 890 523Q966 511 1000 476V650H0Z"/>
<path d="M0 548H1000V650H0Z" fill="url(#water)"/>
<g stroke="#e3baef" stroke-width="2" opacity=".65"><path d="M430 560h78m24 10h137m-250 8h90m-38 14h132m-58 9h45m-123 8h52m36 10h100m-200 10h240"/></g>
<path fill="#1c2557" d="M0 492 74 490 142 509 235 521 306 547 416 571 0 588ZM1000 488 892 497 805 539 688 554 654 574H1000Z"/>
<g id="trees" fill="#1c2557"></g>
<path fill="#121b42" d="M0 550 148 587 252 598 329 606 456 650H0ZM1000 557 934 573 881 598 794 612 638 650H1000Z"/>
<g id="pines" fill="#121b42"></g>
</svg>
`;
const cat=`<svg class="cat" viewBox="0 0 250 228" aria-hidden="true">
<g stroke="#172046" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">
<path d="M90 207Q31 212 22 174Q14 145 36 149Q48 150 48 166Q45 186 82 177" fill="#e4bc93"/>
<path d="M64 200Q52 163 85 136L139 140Q162 160 158 199Q128 211 64 200" fill="#ffe9bd"/>
<path d="M92 202Q87 171 113 153Q140 151 140 199" stroke="none" fill="#fff9e7"/>
<path class="scarf" d="M91 145Q72 132 47 127L9 113 21 136 9 145Q46 163 88 153Z" fill="#f4766f"/>
<path d="M70 126Q110 146 151 119Q164 122 154 143Q116 167 72 145Q62 136 70 126Z" fill="#fd8171"/>
<g transform="rotate(-9 110 90)">
<path d="M58 75 60 26Q62 12 77 25L100 47Q117 44 132 49L158 28Q170 22 170 42L169 76Q183 101 168 120Q151 141 108 139Q70 140 54 115Q43 98 58 75Z" fill="#ffeac0"/>
<path d="M67 58 69 35 87 52ZM147 54 161 38 161 62Z" stroke="none" fill="#fc9e91"/>
<path d="M96 48Q103 68 109 48M121 49Q125 66 132 51" stroke="#d5a472" stroke-width="6"/>
<path d="M89 90v5M147 86v5" stroke-width="10"/>
<path d="M111 100q6 8 11 0q5 7 11-1" stroke-width="3" fill="none"/>
<path d="M71 102l11-1M153 99l9-1" stroke="#ffad9c" stroke-width="7"/>
</g>
<path d="M149 173Q175 138 187 166Q186 182 153 193Z" fill="#ffeac0"/>
<path d="M191 155 213 100" stroke="#d5b38e" stroke-width="6"/>
<path d="m219 58 5 15 16 3-13 11 1 16-14-8-15 6 4-16-11-12 17-1Z" fill="#ffe067" stroke="#ffeaa1" stroke-width="3"/>
<path d="M64 192Q66 182 80 187Q91 191 89 203H63ZM130 203Q132 184 149 187Q160 188 161 203Z" fill="#ffebc4"/>
<path d="M27 209 64 201 174 201 212 213 222 228H17Z" fill="#384572"/>
</g></svg>
`;
/* 성, 몬스터, 마법 효과는 모두 브라우저에서 그린다. */
const castle = `<svg class="castle" viewBox="0 0 260 296" fill="none" aria-hidden="true">
<defs>
 <linearGradient id="tower" x2="1" y2=".2"><stop stop-color="#667ac7"/><stop offset=".5" stop-color="#c9ceff"/><stop offset="1" stop-color="#8890de"/></linearGradient>
 <linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#c876fa"/><stop offset="1" stop-color="#6348ae"/></linearGradient>
 <g id="window"><path d="M-5 0v-10q5-12 10 0V0Z" fill="#ffe28d" stroke="#455495" stroke-width="3"/><path d="M-1-10V-4" stroke="#fff8bf" stroke-width="2"/></g>
 <g id="towerSmall" stroke="#252c69" stroke-width="4" stroke-linejoin="round">
  <path d="M-24 171V58H24V171Z" fill="url(#tower)"/><path d="M-25 69H24M-25 114H24" stroke="#7078ba" stroke-width="3"/>
  <path d="M-33 59 0 0 33 59Z" fill="url(#tile)"/><path d="M0 0 33 59H6Z" fill="#453b97" stroke="none"/>
  <circle r="5" fill="#ffdb73"/><use href="#window" y="98"/><use href="#window" y="143"/>
 </g>
</defs>
<g stroke-linejoin="round" stroke="#252c69" stroke-width="4">
 <path d="M120 72V10" stroke="#ffde91"/><path d="M122 12Q144 3 158 14T194 16L175 29 190 45Q167 48 153 38T122 36Z" fill="#ff767c"/>
 <path d="M149 17l4 6 7 2-7 2-4 6-2-7-7-3 7-1Z" fill="#fff4be" stroke="none"/>
 <use href="#towerSmall" transform="translate(62 70) scale(.96 1.15)"/>
 <use href="#towerSmall" transform="translate(182 85) scale(.93 1.05)"/>
 <path d="M81 240V130H158V240" fill="url(#tower)"/>
 <path d="M68 130 120 52 171 130Z" fill="url(#tile)"/><path d="m120 52 7 78h44Z" fill="#52439d"/>
 <circle cx="120" cy="52" r="5" fill="#ffe488"/><path d="M72 131H167" stroke="#f4c0e5"/>
 <use href="#window" transform="translate(100 163) scale(1.1)"/><use href="#window" transform="translate(121 163) scale(1.1)"/><use href="#window" transform="translate(142 163) scale(1.1)"/>
 <path d="M24 262V178H46V190H63V178H85V190H100V178H122V190H139V178H161V190H178V178H200V190H217V178H235V262Z" fill="url(#tower)"/>
 <path d="M25 202H234M26 255H234" stroke="#666cb3"/>
 <path d="M87 263V232Q118 190 151 232V263Z" fill="#504881"/><path d="M96 263V235Q118 208 142 235V263Z" fill="#ec9c55"/>
 <path d="M108 227V262M121 222V262M133 227V262" stroke="#9c594b" stroke-width="3"/>
 <use href="#window" x="55" y="237"/><use href="#window" x="190" y="237"/>
 <path d="M-16 266 29 250 63 260 146 252 200 263 229 252 254 271 263 296H-16Z" fill="#274670"/>
 <path d="M-5 258 26 247 54 256 101 249 154 254 189 258 231 248 253 262 220 260 185 269 139 261 103 264 37 263 0 272Z" fill="#58c3b5" stroke="#22556d"/>
</g></svg>`;

export function ghost(kind) {
 const c=[['#6ef9df','#34b4cb','#2d549e'],['#e4acff','#a772ef','#593aaf'],['#ffc1df','#f77eaa','#ab457e'],['#f898e7','#aa69e9','#63178b']][kind];
 const king=kind===3;
 const wings=(king||kind===1)?'<path d="M45 77Q19 47 5 58Q19 64 14 81Q28 73 29 94L49 91M95 77Q121 47 135 58Q121 64 126 81Q112 73 111 94L91 91" fill="#7753b4" stroke="#302859" stroke-width="4" stroke-linejoin="round"/>':'';
 const crown=king?'<path d="m44 45-9-30 23 11L70 6l12 20 23-11-9 30Z" stroke="#7a4712" stroke-width="3.4" fill="#ffda59"/><path d="m70 22 7 9-7 10-7-10Z" fill="#fb5c77"/><path d="M46 45Q70 39 94 45" stroke="#fff0ab" stroke-width="5" stroke-linecap="round"/>':'';
 return `<svg class="pet" viewBox="0 0 140 130" aria-hidden="true">${wings}
 <path d="M26 87Q24 37 69 36Q114 34 114 90L119 109Q112 120 98 111Q85 127 70 112Q52 126 40 112Q25 122 21 110Z" fill="${c[2]}" stroke="#282850" stroke-width="4.5" stroke-linejoin="round"/>
 <path d="M28 85Q26 39 69 38Q111 37 112 87L115 104Q104 111 97 103Q85 117 69 104Q54 116 42 102Q30 110 26 104Z" fill="${c[1]}"/>
 <path d="M32 80Q31 40 70 40Q104 40 108 75Q92 67 82 71Q56 78 32 80" fill="${c[0]}" opacity=".65"/>
 <path d="M44 57q6-9 19-10" stroke="white" opacity=".74" stroke-width="6" stroke-linecap="round"/>
 <path d="M45 68Q60 62 70 66Q102 59 101 81Q101 99 71 97Q38 100 37 81Q37 72 45 68" fill="#2e2b63"/>
 <g fill="#fff9dd"><ellipse cx="54" cy="80" rx="5.5" ry="8"/><ellipse cx="84" cy="80" rx="5.5" ry="8"/></g>
 ${king?'<path d="m45 67 18 8M94 67 76 75" stroke="#2e2b63" stroke-width="6"/><path d="M64 92Q69 87 74 92" fill="none" stroke="#ffdcad" stroke-width="2.5"/>':'<path d="M64 88Q69 95 74 88" fill="none" stroke="#ffd4ef" stroke-width="2.6"/>'}
 <path d="M41 89h7M90 89h7" stroke="#ec92be" stroke-width="3.2" stroke-linecap="round"/>${crown}</svg>`
}
export const pixelHeart='<svg width="22" height="21" viewBox="0 0 24 22" aria-hidden="true"><path fill="currentColor" d="M3 1h7v3h4V1h7v3h3v9h-3v3h-3v3h-4v3h-4v-3H6v-3H3v-3H0V4h3Z"/><path d="M4 8V5h4" stroke="#fff8" fill="none" stroke-width="2"/></svg>';
export const ice='<svg viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"><path d="M12 1v22M3 7l18 10M3 17 21 7M9 3l3 3 3-3M9 21l3-3 3 3M3 11l4-2-1-4M21 13l-4 2 1 4M3 13l4 2-1 4M21 11l-4-2 1-4"/></svg>';
// 같은 장면을 메뉴와 게임에 동시에 표시해도 그라데이션과 그림 참조가 겹치지 않는다.
export function landscape(id, defense, preview=false) {
  let seed=41;
  const rand=()=>((seed=seed*16807%2147483647)-1)/2147483646;
  const shines=Array.from({length:52},(_,i)=>
    `<i style="left:${rand()*99}%;top:${rand()*73}%;opacity:${.22+rand()*.73};font-size:${5+rand()*11}px">${i%6?'•':'✦'}</i>`).join('');
  function forest(near) {
    let result='';
    for(let i=0;i<65;i++){
      const t=rand(), x=t*(near?185:290), y=near?580+t*46:500+t*60;
      const size=(near?1.65:1.2)*(.5+rand()*.68)*(1-.55*t);
      result+=`<use href="#pine" transform="translate(${i%2?x:1000-x} ${y}) scale(${size})"/>`;
    }
    return result;
  }
  const land=scenery.replace('id="trees"', 'class="trees"').replace('id="pines"', 'class="pines"')
    .replace('fill="#1c2557"></g>', 'fill="#1c2557">'+forest(false)+'</g>')
    .replace('fill="#121b42"></g>', 'fill="#121b42">'+forest(true)+'</g>');
  let detail='';
  if(preview) detail=defense?`<div class="crew">${ghost(0)}${ghost(3)}${ghost(2)}</div>`:
    `<div class="constellation">${star}${star}${star}</div>`;
  const illustration=(land+(defense?castle:'')+cat+detail)
    .replace(/(id="|href="#|url\(#)([a-zA-Z]+)/g, '$1'+id+'-$2');
  return `<div class="landscape" aria-hidden="true">${shines}${illustration}</div>`;
}
