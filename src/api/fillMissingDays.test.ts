import { describe, expect, it, vi, afterEach } from 'vitest'
import { fillMissingDays, summariseRawDay } from '@/api/fillMissingDays'
import type { AnnualClimatePayload } from '@/types/weather'

const line = (time: string, t: number, rain: number) =>
  JSON.stringify({ observation_time_utc: time, temperature_c: t, rain_today_mm: rain })

// Shape of 19 Dec 2026: high 9.4 at 12:00, low 0.8 at 23:24, 4.6 mm by the end of the day.
const day19 = [
  line('2026-12-19T00:01:43+00:00', 7.5, 0),
  line('2026-12-19T11:59:50+00:00', 9.4, 3.2),
  line('2026-12-19T18:00:00+00:00', 4.0, 4.6),
  line('2026-12-19T23:23:50+00:00', 0.8, 4.6),
  'not json',
  line('2026-12-19T23:59:51+00:00', 0.9, 4.6),
].join('\n')

const rec = (date: string, max: number) => ({ date, maxTempC: max, minTempC: 1, meanTempC: 2, rainfallMm: 0, status: 'finalised' as const })

describe('fillMissingDays', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('works out a day from its raw readings', () => {
    expect(summariseRawDay('2026-12-19', day19)).toEqual({
      date: '2026-12-19', maxTempC: 9.4, minTempC: 0.8, meanTempC: 5.1, rainfallMm: 4.6, status: 'finalised',
    })
  })

  it('adds a skipped day, in date order, and leaves other days alone', async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(day19))
    vi.stubGlobal('fetch', fetchMock)
    const payload = { through: '2026-12-20', records: [rec('2026-12-18', 9.5), rec('2026-12-20', 8)] } as unknown as AnnualClimatePayload
    const out = await fillMissingDays(payload)
    expect(out.records.map((r) => r.date)).toEqual(['2026-12-18', '2026-12-19', '2026-12-20'])
    expect(out.records[1].maxTempC).toBe(9.4)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/archive\/2026\/12\/19\.jsonl$/)
  })

  it('fetches nothing when no day is missing, and keeps the gap if the raw file is absent', async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response('', { status: 404 }))
    vi.stubGlobal('fetch', fetchMock)
    const full = { through: '2026-12-18', records: [rec('2026-12-17', 9), rec('2026-12-18', 9.5)] } as unknown as AnnualClimatePayload
    expect(await fillMissingDays(full)).toBe(full)
    expect(fetchMock).not.toHaveBeenCalled()
    const gap = { through: '2026-12-20', records: [rec('2026-12-18', 9.5), rec('2026-12-20', 8)] } as unknown as AnnualClimatePayload
    expect((await fillMissingDays(gap)).records).toHaveLength(2)
  })
})
