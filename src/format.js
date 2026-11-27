/** 숫자·날짜 표기와 화면 문구 상수 (JSX 없음) (App.jsx에서 나눔) */
import { num } from './lib.js'

// 심리 상태 한 줄 설명
export const MOOD = {
  '극단적 공포': '투자자들이 크게 겁먹은 상태예요',
  공포: '투자자들이 조심스러워하고 있어요',
  중립: '한쪽으로 쏠리지 않은 차분한 상태예요',
  탐욕: '투자자들이 낙관적인 분위기예요',
  '극단적 탐욕': '시장이 과열된 상태예요',
}

// 구성 지표를 일반 투자자 말로 바꾼 것 (계산 방식은 README 참고)
const LEVEL = ['매우 나쁨', '나쁨', '보통', '좋음', '매우 좋음']

export const levelOf = (s) => LEVEL[Math.min(4, Math.floor(s / 20))]

export const PLAIN = {
  breadth: {
    name: '오르는 종목 수',
    text: (raw) => {
      const up = Math.round(raw * 100)
      return up >= 50
        ? `최근 열흘 동안 오른 종목이 내린 종목보다 많았어요 (오른 종목 ${up}%)`
        : `최근 열흘 동안 내린 종목이 더 많았어요 (오른 종목 ${up}%)`
    },
  },
  momentum: {
    name: '주가 흐름',
    text: (raw) => `코스피가 최근 6개월 평균보다 ${Math.abs(raw * 100).toFixed(0)}% ${raw < 0 ? '낮아요' : '높아요'}`,
  },
  volatility: {
    name: '시장 안정감',
    text: (_, s) =>
      s < 20 ? '하루하루 크게 출렁이고 있어요'
        : s < 40 ? '평소보다 많이 흔들리고 있어요'
          : s < 60 ? '평소만큼 움직이고 있어요'
            : s < 80 ? '평소보다 차분해요'
              : '아주 잔잔하게 움직이고 있어요',
  },
  risk_appetite: {
    name: '중소형주 분위기',
    text: (raw) => `최근 한 달 코스닥이 코스피보다 ${Math.abs(raw * 100).toFixed(1)}% ${raw < 0 ? '부진했어요' : '더 올랐어요'}`,
  },
  turnover: {
    name: '거래 활발함',
    text: (raw) => `요즘 거래대금이 평소의 ${Math.round(raw * 100)}% 수준이에요`,
  },
  // 새 지수(CNN 구조 참고)의 지표
  strength: {
    name: '신고가 종목',
    text: (raw) => raw >= 0
      ? `1년 중 가장 비싸진 종목이 가장 싸진 종목보다 많아요 (전체의 ${(raw * 100).toFixed(1)}%p 차이)`
      : `1년 중 가장 싸진 종목이 가장 비싸진 종목보다 많아요 (전체의 ${Math.abs(raw * 100).toFixed(1)}%p 차이)`,
  },
  breadth_amt: {
    name: '돈이 몰린 쪽',
    text: (raw) => `최근 열흘 거래대금의 ${Math.round(raw * 100)}%가 오른 종목에 몰렸어요`,
  },
  vol_ratio: {
    name: '시장 안정감',
    text: (raw) => raw >= 1
      ? `요즘 출렁임이 최근 두 달 평균보다 ${Math.round((raw - 1) * 100)}% 커졌어요`
      : `요즘 출렁임이 최근 두 달 평균보다 ${Math.round((1 - raw) * 100)}% 작아졌어요`,
  },
  credit: {
    name: '회사 돈 빌리기',
    text: (raw) => `신용이 낮은 회사는 높은 회사보다 이자를 ${raw.toFixed(2)}%p 더 내요. 벌어질수록 불안하다는 뜻이에요`,
  },
  safe_haven: {
    name: '주식 vs 채권',
    text: (raw) => raw >= 0
      ? `최근 한 달 주식이 국채보다 ${(raw * 100).toFixed(1)}% 더 벌었어요`
      : `최근 한 달 국채가 주식보다 ${Math.abs(raw * 100).toFixed(1)}% 더 벌었어요 (안전한 곳으로 돈이 이동)`,
  },
  fx: {
    name: '원화 가치',
    text: (raw) => raw >= 0
      ? `한 달 새 달러가 ${(raw * 100).toFixed(1)}% 비싸졌어요 (원화 약세, 외국인에게 불리)`
      : `한 달 새 달러가 ${Math.abs(raw * 100).toFixed(1)}% 싸졌어요 (원화 강세, 외국인에게 유리)`,
  },
}

export const arrow = (v) => (v > 0 ? '▲' : v < 0 ? '▼' : '')

// 시각 표기는 화면 전체에서 두 가지로만: 장중 '실시간 15:08' · 장 끝난 뒤 '11.17 마감'
export const mmdd = (iso) => `${iso.slice(5, 7)}.${iso.slice(8, 10)}`

export const stamp = (live) => (live ? (live.open ? `실시간 ${live.time.slice(0, 5)}` : `${mmdd(live.date)} 마감`) : '')

export const signed = (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`

/* ------------------------------------------------------------ 오늘의 시장 */

export const won = (eok) => {
  const a = Math.abs(eok)
  return a >= 10000 ? `${(a / 10000).toFixed(1)}조원` : `${num(a)}억원`
}

export const SORTS = [
  ['watch', '★ 관심종목'], ['score', '투자매력도순'], ['amount', '거래대금 상위'], ['marcap', '시가총액'],
  ['up', '상승'], ['down', '하락'], ['volume', '거래량 상위'], ['dividend', '배당 빠른 순'],
]

// 억 단위 숫자 → "816조 6,905억"
export const eokFmt = (eok) => {
  if (eok == null) return '–'
  const jo = Math.floor(eok / 10000), rest = Math.round(eok % 10000)
  return jo ? `${num(jo)}조${rest ? ` ${num(rest)}억` : ''}` : `${num(rest)}억`
}

export const signedWon = (v) => (v == null ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${won(v)}`)

export const GRADE_COLOR = {
  'A+': 'var(--greed-2)', A: 'var(--greed-2)', 'B+': 'var(--greed-1)', B: 'var(--greed-1)',
  'C+': 'var(--neutral)', C: 'var(--neutral)', 'C-': 'var(--fear-1)', D: 'var(--fear-2)',
}

export const md = (iso) => (iso ? `${+iso.slice(5, 7)}월 ${+iso.slice(8, 10)}일` : '–')

export const ago = (t) => {
  if (!t) return ''
  const m = Math.round((Date.now() - new Date(t.replace(' ', 'T') + ':00').getTime()) / 60000)
  if (m < 1) return '방금'
  if (m < 60) return `${m}분 전`
  if (m < 60 * 24) return `${Math.floor(m / 60)}시간 전`
  return t.slice(5, 10).replace('-', '.')
}

export const isFresh = (t) => t && Date.now() - new Date(t.replace(' ', 'T') + ':00').getTime() < 30 * 60000
