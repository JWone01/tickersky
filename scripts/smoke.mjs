// 화면 자동 점검: 모든 탭을 넓은 화면·노트북·휴대폰 폭으로 열어
// 스크립트 오류, 실패한 API 요청(5xx), 가로 넘침, 빈 화면을 찾는다.
//
//   npm run smoke                         # 기본 http://127.0.0.1:5280 (백엔드와 화면 서버가 켜져 있어야 함)
//   BASE=http://127.0.0.1:8000 npm run smoke
//   CHROME=/path/to/chrome npm run smoke  # 브라우저 위치 (없으면 playwright 기본 위치)
//
// 공용 서버에서 부담을 줄이려고 한 번에 한 페이지씩, 브라우저 하나로 순서대로 연다.
import { chromium } from 'playwright-core'

const BASE = process.env.BASE ?? 'http://127.0.0.1:5280'
const PAGES = [
  ['홈', '#dash', '.grid'],
  ['내 주식', '#my', '.my-empty, .my-page'],
  ['커뮤니티', '#board', '.board, .card'],
  ['종목 목록', '#stocks', '.stock-list, .stocks, table'],
  ['종목 상세', '#stocks/005930', '.sd-head'],
  ['종목 채팅', '#stocks/005930/chat', '.live-chat'],
  ['환율', '#fx/USD', '.card'],
  ['과거 검증', '#backtest', '.card'],
]
const SIZES = [['넓은 화면', 1920, 1080], ['노트북', 1280, 800], ['휴대폰', 390, 844]]

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {})
const problems = []
for (const [sizeName, w, h] of SIZES) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } })
  const page = await ctx.newPage()
  let errs = []
  page.on('pageerror', (e) => errs.push(`스크립트 오류: ${e.message}`))
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) errs.push(`API ${r.status()}: ${r.url().replace(BASE, '')}`) })
  for (const [name, hash, sel] of PAGES) {
    errs = []
    const t = Date.now()
    await page.goto(`${BASE}/${hash}`)
    const ok = await page.waitForSelector(sel, { timeout: 30000 }).then(() => true).catch(() => false)
    await page.waitForTimeout(1500)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    const msgs = [...errs]
    if (!ok) msgs.push(`화면 요소(${sel})가 30초 안에 안 보임`)
    if (overflow > 1) msgs.push(`가로로 ${overflow}px 넘침`)
    console.log(`${msgs.length ? '✗' : '✓'} ${sizeName.padEnd(5)} ${name.padEnd(6)} ${((Date.now() - t) / 1000).toFixed(1)}초${msgs.length ? ' — ' + msgs.join(' / ') : ''}`)
    if (msgs.length) problems.push(`${sizeName} ${name}: ${msgs.join(' / ')}`)
  }
  await ctx.close()
}
await browser.close()
console.log(problems.length ? `\n문제 ${problems.length}곳` : '\n모든 화면 정상')
process.exit(problems.length ? 1 : 0)
