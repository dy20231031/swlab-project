"""Memory Fit 브라우저 검사. 저장소 최상위 폴더에서 py tests/check_study.py 실행.

Requires Playwright and Chromium only for these tests. Uses a disposable profile.
No learner data or remote website is used.
"""
import argparse
import csv
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


# Prepare a disposable wordbook through the app's own functions.
SETUP = """async () => {
    const {emptyBook,putCard,recordAttempt,KEY} = await import('./src/wordbook.js');
    const {loadModel,sessionGoal,nextReview} = await import('./src/review_planner.js');
    const model = await loadModel();
    let book=emptyBook();
    for(let i=0;i<60;i++) book=putCard(book,'term'+i,'단어'+i);
    const t=Date.now();
    const quiz=recordAttempt(book,model,book.cards[0].id,
        {kind:'learn',answer:'',usedHint:false,startedAt:t},t);
    // Start a separate case one day later so the first card is due.
    const days=[['wrong',2,1],['hint',3,0],['correct',3,0],
        ['correct',4,0],['correct',5,0]].map(([result,right,wrong])=>
            nextReview(model,{result,right,wrong}).days);
    const counts=[];
    for (const m of [5,10,15]) for (const s of [20,30,40]) {
        let n=0;
        while (n<60 && sessionGoal(m,n,n*s,60).extra>0 && (n+1)*s<=m*60) n++;
        counts.push([m,s,n]);
    }
    return {book,quiz,days,counts,KEY};
}"""

LEARN = """([m,s,storageKey]) => {
    const press = sel => document.querySelector(sel).click();
    press('[data-action=time][data-id="'+m+'"]');
    press('[data-action=start]');
    let n=0;
    while(document.querySelector('[data-study=learn]') && n<60) {
        window.testNow+=s*1000;
        press('[data-study=learn]'); n++;
        if(!document.querySelector('[data-study=next]')) break;
        press('[data-study=next]');
    }
    return JSON.parse(localStorage.getItem(storageKey)).events.length;
}"""


def run(page, url):
    page.add_init_script("""window.testNow=new Date('2026-12-13T10:00:00+09:00').valueOf();
        Date.now=()=>window.testNow;""")
    page.set_default_timeout(5000)
    page.goto(url)
    page.wait_for_selector('[data-action=sampleAll]')
    data = page.evaluate(SETUP)

    def reset(key):
        page.evaluate("([key,v])=>localStorage.setItem(key,JSON.stringify(v))",
                      [data['KEY'], data[key]])
        page.reload()
        page.wait_for_selector('[data-action=start]')

    for m, s, calc in data['counts']:
        reset('book')
        got = page.evaluate(LEARN, [m, s, data['KEY']])
        yield '시간 맞춤', f'{m}분 / {s}초', m*60//s, calc, got

    for name, expected, got in zip(['오답', '힌트', '3회 정답', '4회 정답', '5회 정답'],
                                   [1, 1, 2, 6, 14], data['days'], strict=True):
        yield '복습일 함수', name, expected, got, ''

    for ms in (-1, 0, 1):
        reset('quiz')
        page.evaluate("""() => {
            window.testNow += 86400000;
            document.querySelector('[data-action=time][data-id="5"]').click();
            document.querySelector('[data-action=start]').click();
        }""")
        page.wait_for_selector('#quiz')
        page.evaluate("offset => {window.testNow+=300000+offset;}", ms)
        # Let the 250 ms timer run before submitting the already open question.
        page.wait_for_timeout(380)
        got = page.evaluate("""storageKey => {
            const f=document.querySelector('#quiz');
            if(f) {f.querySelector('#answer').value='term59';f.requestSubmit();}
            const log=JSON.parse(localStorage.getItem(storageKey)).events;
            return log.filter(e=>e.kind==='quiz' && e.firstCorrect).length;
        }""", data['KEY'])
        yield '마감 시각', f'종료 시각 {ms:+} ms', int(ms <= 0), '', got

    # 5분, 10분, 15분의 모든 초 단위 경과 시간과 완료 수를 조합한다.
    errors = page.evaluate("""async () => {
        const {sessionGoal} = await import('./src/review_planner.js');
        let mismatches = 0;
        for (const m of [5, 10, 15]) {
            for (let n = 3; n < 50; n++) {
                for (let t = 1; t <= m * 60; t++) {
                    const expected = Math.min(50, Math.floor(m * 60 * n / t));
                    if (sessionGoal(m, n, t, 50).total !== expected) mismatches++;
                }
            }
        }
        return mismatches;
    }""")
    yield '학습량 계산', '84,600개 조합 중 불일치 수', 0, errors, ''

    # 단어장 수정 후에도 과거 기록은 유지되고 연습 정답만 바뀌어야 한다.
    reset('book')
    page.evaluate("""async () => {
        const {putCard,emptyBook,recordAttempt,KEY} = await import('./src/wordbook.js');
        const {loadModel} = await import('./src/review_planner.js');
        const model = await loadModel();
        let b = putCard(emptyBook(), 'aple', '기존 뜻');
        const id = b.cards[0].id, t = Date.now();
        b = recordAttempt(b,model,id,{kind:'learn',startedAt:t},t);
        b = recordAttempt(b,model,id,{kind:'quiz',answer:'apple',startedAt:t},t);
        b = putCard(b,'apple','사과',id);
        localStorage.setItem(KEY,JSON.stringify(b));
    }""")
    page.reload()
    page.wait_for_selector('#hosting', state='hidden')
    page.click('#navHistory')
    page.click('[data-action=practice]')
    updated = '사과' in page.locator('#modal').inner_text()
    page.fill('#answer', 'apple')
    page.click('#quiz button.primary')
    correct = '정답이에요!' in page.locator('#modal').inner_text()
    events = page.evaluate("key=>JSON.parse(localStorage.getItem(key)).events", data['KEY'])
    preserved = len(events) == 2 and events[-1]['word'] == 'aple'
    yield '오답 연습', '수정된 뜻과 철자 사용, 이력 보존', 1, '', int(updated and correct and preserved)

    # 잘못된 저장값을 자동으로 지우지 않고 정상 백업으로 복원한다.
    key = data['KEY']
    page.evaluate("key=>localStorage.setItem(key,'{bad')", key)
    page.reload()
    page.wait_for_selector('#alert')
    page.click('[data-action=data]')
    with page.expect_download() as download:
        page.click('[data-action=rawBackup]')
    original = download.value.path().read_bytes() == b'{bad'
    page.set_input_files('#restore', {'name':'book.json', 'mimeType':'application/json',
                                     'buffer':json.dumps(data['book']).encode()})
    page.wait_for_selector('[data-action=confirmRestore]')
    intact = page.evaluate('key=>localStorage.getItem(key)', key) == '{bad'
    page.click('[data-action=confirmRestore]')
    page.wait_for_selector('[data-action=start]')
    restored = page.evaluate("key=>JSON.parse(localStorage.getItem(key))", key) == data['book']
    yield '백업 복원', '원본 보존, 확인 후 복원', 1, '', int(original and intact and restored)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path.cwd())
    parser.add_argument('--csv', type=Path, help='Optional path for a new results file')
    parser.add_argument('--browser', type=Path, help='Optional local Chromium executable')
    args = parser.parse_args()
    if not (args.root / 'src/study.js').is_file():
        parser.error('저장소 최상위 폴더에서 실행하거나 --root 로 지정하세요.')
    results = []
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=str(args.root.resolve()))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                options = {'executable_path': str(args.browser.resolve())} if args.browser else {}
                browser = pw.chromium.launch(**options)
                page = browser.new_page(timezone_id='Asia/Seoul', locale='ko-KR')
                for test, cond, want, calc, app in run(page, f'http://127.0.0.1:{server.server_port}/'):
                    ok = all(n == want for n in [calc, app] if n != '')
                    row = [test, cond, want, calc, app, 'PASS' if ok else 'FAIL']
                    print(*row)
                    results.append(row)
                browser.close()
        finally:
            server.shutdown()
    if args.csv:
        with args.csv.open('x', encoding='utf-8-sig', newline='') as f:
            csv.writer(f).writerows([['구분','조건','기대값','함수 계산값','화면 확인값','판정'],*results])
    passed = sum(r[-1]=='PASS' for r in results)
    print(f'{passed} / {len(results)} 통과')
    return int(passed != len(results))


if __name__=='__main__':
    raise SystemExit(main())
