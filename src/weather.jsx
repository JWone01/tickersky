// 시장 분위기 5단계를 날씨로: 극단적 공포 ⛈ · 공포 🌧 · 중립 ☁ · 탐욕 ☀ · 극단적 탐욕(과열) 🔥
export const WEATHER = {
  '극단적 공포': { name: '천둥번개', icon: 'storm' },
  공포: { name: '비', icon: 'rain' },
  중립: { name: '흐림', icon: 'cloud' },
  탐욕: { name: '맑음', icon: 'sun' },
  '극단적 탐욕': { name: '폭염', icon: 'heat' },
}

const SUN = <><circle cx="12" cy="12" r="4.2" /><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" /></>
const CLOUD = <path d="M7 18h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.9 9.2 4.4 4.4 0 0 0 7 18z" />
const PATHS = {
  sun: SUN,
  cloud: CLOUD,
  rain: <><path d="M7 14.5h10a3.6 3.6 0 0 0 .5-7.2A5 5 0 0 0 7.6 6.6 4 4 0 0 0 7 14.5z" /><path d="M8.5 17.5l-1 2.5M12.5 17.5l-1 2.5M16.5 17.5l-1 2.5" /></>,
  storm: <><path d="M7 14h10a3.6 3.6 0 0 0 .5-7.2A5 5 0 0 0 7.6 6.1 4 4 0 0 0 7 14z" /><path d="M12.5 15.5l-2 3.5h3l-2 3.5" /></>,
  heat: <><circle cx="12" cy="12" r="5" /><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" /><path d="M12 9.3c1 1.1 1.6 1.9 1.6 2.9a1.6 1.6 0 0 1-3.2 0c0-.6.3-1 .7-1.4" /></>,
}

export function WeatherIcon({ band, size = 18, kind }) {
  const k = kind ?? WEATHER[band]?.icon ?? 'cloud'
  return (
    <svg className="wx-icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{PATHS[k]}</svg>
  )
}
