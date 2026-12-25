import test from 'node:test';
import assert from 'node:assert/strict';
import { condition, parseForecast, parsePlaces, longDate } from '../js/weather-data.js';

test('WMO codes map to Vietnamese text and an icon', () => {
  assert.deepEqual(condition(0), { text: 'Trời quang', kind: 'clear' });
  assert.equal(condition(99).kind, 'storm');
  assert.equal(condition(1234).text, 'Không rõ');
});

test('forecast splits today from the next four days', () => {
  const f = parseForecast({
    current: { temperature_2m: 27.6, weather_code: 3, is_day: 0 },
    daily: {
      time: ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29'],
      weather_code: [3, 61, 0, 95, 45],
      temperature_2m_max: [30.5, 29, 28, 27, 26],
      temperature_2m_min: [22.4, 21, 20, 19, 18],
      precipitation_probability_max: [40, 80, 0, 90, 10],
    },
  });
  assert.equal(f.temp, 28);
  assert.equal(f.night, true);
  assert.deepEqual([f.today.high, f.today.low, f.today.rain], [31, 22, 40]);
  assert.deepEqual(f.next.map(d => d.code), [61, 0, 95, 45]);
  assert.equal(longDate(f.today.date), 'Thứ Sáu, 25/12');
});

test('missing temperatures stay unavailable instead of becoming 0', () => {
  const f = parseForecast({
    current: { temperature_2m: null, weather_code: 0, is_day: 1 },
    daily: { time: ['2026-12-25'], weather_code: [0], temperature_2m_max: [null], temperature_2m_min: [0], precipitation_probability_max: [null] },
  });
  assert.deepEqual([f.temp, f.today.high, f.today.low], [null, null, 0]);
});

test('a search with no match gives no places', () => {
  assert.deepEqual(parsePlaces({}), []);
});
