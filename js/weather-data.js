// Pure helpers for the weather screen: Open-Meteo URLs and responses, WMO codes, date labels.

const WMO = [
  [[0], 'Trời quang', 'clear'],
  [[1], 'Ít mây', 'partly'],
  [[2], 'Mây rải rác', 'partly'],
  [[3], 'Nhiều mây', 'cloud'],
  [[45, 48], 'Sương mù', 'fog'],
  [[51, 53, 55], 'Mưa phùn', 'rain'],
  [[56, 57], 'Mưa phùn lạnh buốt', 'rain'],
  [[61], 'Mưa nhỏ', 'rain'],
  [[63], 'Mưa vừa', 'rain'],
  [[65], 'Mưa to', 'rain'],
  [[66, 67], 'Mưa băng giá', 'rain'],
  [[71, 73, 75, 77], 'Tuyết rơi', 'snow'],
  [[80, 81], 'Mưa rào', 'rain'],
  [[82], 'Mưa rào rất to', 'rain'],
  [[85, 86], 'Mưa tuyết', 'snow'],
  [[95], 'Có dông', 'storm'],
  [[96, 99], 'Dông kèm mưa đá', 'storm'],
];

/** WMO weather code to { text, kind }. */
export function condition(code) {
  const [, text, kind] = WMO.find(([codes]) => codes.includes(code)) || [null, 'Không rõ', 'cloud'];
  return { text, kind };
}

export const searchUrl = name => `https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name, count: 5, language: 'vi' })}`;

export const forecastUrl = ({ lat, lon }) => `https://api.open-meteo.com/v1/forecast?${new URLSearchParams({
  latitude: lat,
  longitude: lon,
  current: 'temperature_2m,weather_code,is_day',
  daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
  timezone: 'auto',
  forecast_days: 5,
})}`;

export const parsePlaces = json => (json.results || []).map(r => ({
  name: r.name,
  region: [r.admin1, r.country].filter(Boolean).join(', '),
  lat: r.latitude,
  lon: r.longitude,
}));

const degrees = value => value == null ? null : Math.round(value);

/** Today plus the next four days, temperatures rounded to whole degrees; missing readings stay null. */
export function parseForecast({ current, daily }) {
  if (!daily.time.length) throw new Error('Không có dữ liệu dự báo.');
  const days = daily.time.map((date, i) => ({
    date,
    code: daily.weather_code[i],
    high: degrees(daily.temperature_2m_max[i]),
    low: degrees(daily.temperature_2m_min[i]),
    rain: daily.precipitation_probability_max[i],
  }));
  return {
    temp: degrees(current.temperature_2m),
    code: current.weather_code,
    night: current.is_day === 0,
    today: days[0],
    next: days.slice(1, 5),
  };
}

const WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const two = n => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' or Date to a local Date. */
const toDate = d => typeof d === 'string' ? new Date(`${d}T00:00`) : d;

export const longDate = d => { const t = toDate(d); return `${WEEKDAYS[t.getDay()]}, ${two(t.getDate())}/${two(t.getMonth() + 1)}`; };
export const weekday = d => WEEKDAYS[toDate(d).getDay()];
export const clock = t => `${two(t.getHours())}:${two(t.getMinutes())}`;
export const dayMonth = t => `${two(t.getDate())}/${two(t.getMonth() + 1)}`;
