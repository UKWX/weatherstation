import { PUBLIC_STATION_DATA_BASE_URL } from '@/config/weather'
import { flatlineTemperature } from '@/config/qc'
import type { AnnualClimatePayload, ClimateDateString } from '@/types/weather'

type DayRecord = AnnualClimatePayload['records'][number]

/** At most this many missing days are worked out per year (each needs that day's raw file, about 0.5 MB). */
const MAX_FILLED_DAYS = 14

/**
 * Days the station server left out of a year's daily values (for example 19 Dec 2026, skipped by the nightly build),
 * worked out from that day's raw readings the same way the server does: UK-local midnight to midnight, high and low of
 * the readings (QC windows held flat), mean = (high + low) / 2, rain = the day's running total at its end.
 * Only days up to the year's `through` date are filled; a day whose raw file cannot be read stays missing.
 */
export async function fillMissingDays(payload: AnnualClimatePayload): Promise<AnnualClimatePayload> {
  const through = payload.through
  if (!through || !payload.records.length) return payload
  const have = new Set(payload.records.map((r) => r.date))
  const first = payload.records[0].date
  const missing: ClimateDateString[] = []
  for (let ms = Date.parse(`${first}T12:00:00Z`); ; ms += 86_400_000) {
    const day = new Date(ms).toISOString().slice(0, 10) as ClimateDateString
    if (day > through) break
    if (!have.has(day)) missing.push(day)
  }
  if (!missing.length) return payload
  const filled = (await Promise.all(missing.slice(-MAX_FILLED_DAYS).map((d) => dayFromRaw(d).catch(() => null))))
    .filter((r): r is DayRecord => r != null)
  if (!filled.length) return payload
  const records = [...payload.records, ...filled].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return { ...payload, records }
}

export async function dayFromRaw(date: ClimateDateString): Promise<DayRecord | null> {
  const path = `/archive/${date.slice(0, 4)}/${date.slice(5, 7)}/${date.slice(8, 10)}.jsonl`
  const response = await fetch(`${PUBLIC_STATION_DATA_BASE_URL}${path}`)
  if (!response.ok) return null
  return summariseRawDay(date, await response.text())
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const round1 = (v: number) => Math.round(v * 10) / 10

export function summariseRawDay(date: ClimateDateString, text: string): DayRecord | null {
  const rows: { observationTimeUtc: string | null; temperatureC: number | null; rainTodayMm: number | null }[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const o = JSON.parse(line) as Record<string, unknown>
      const time = typeof o.observation_time_utc === 'string' ? o.observation_time_utc : null
      if (!time) continue
      rows.push({ observationTimeUtc: time, temperatureC: num(o.temperature_c) ? o.temperature_c : null, rainTodayMm: num(o.rain_today_mm) ? o.rain_today_mm : null })
    } catch {
      /* skip a broken line */
    }
  }
  rows.sort((a, b) => Date.parse(a.observationTimeUtc ?? '') - Date.parse(b.observationTimeUtc ?? ''))
  const temps = flatlineTemperature(rows).map((r) => r.temperatureC).filter(num)
  if (!temps.length) return null
  const max = Math.max(...temps)
  const min = Math.min(...temps)
  const rain = rows.map((r) => r.rainTodayMm).filter(num)
  return {
    date,
    maxTempC: round1(max),
    minTempC: round1(min),
    meanTempC: Math.round(((max + min) / 2) * 100) / 100,
    rainfallMm: rain.length ? round1(rain[rain.length - 1]) : null,
    status: 'finalised',
  }
}
