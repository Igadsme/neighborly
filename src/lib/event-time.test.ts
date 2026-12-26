import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { dayEndToIso, dayToIso, laterDayToIso, localDay } from "./event-time"

// Reading a bare date as midnight in London showed every Atlanta member the day
// before the one they chose.
describe("choosing a day in Atlanta", () => {
  const zone = process.env.TZ
  beforeAll(() => {
    process.env.TZ = "America/New_York"
  })
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })

  it("keeps the day that was chosen", () => {
    expect(new Date("2026-11-14").getDate()).toBe(13)
    expect(dayToIso("2026-11-14")).toBe("2026-11-14T17:00:00.000Z")
    expect(localDay(dayToIso("2026-11-14"))).toBe("2026-11-14")
    expect(localDay("2026-11-15T02:00:00.000Z")).toBe("2026-11-14")
  })

  it("counts whole days across a clock change", () => {
    // Clocks go back on November 1 and forward on March 14.
    for (const [from, to] of [["2026-10-25", "2026-11-08"], ["2027-03-07", "2027-03-21"]]) {
      const start = dayToIso(from)
      const end = laterDayToIso(start, to)
      expect(Date.parse(end) - Date.parse(start)).toBe(14 * 86_400_000)
      expect(localDay(end)).toBe(to)
    }
  })

  it("lets a deadline run to the end of its day", () => {
    expect(dayEndToIso("2026-11-14")).toBe("2026-11-15T04:59:59.000Z")
    expect(localDay(dayEndToIso("2026-11-14"))).toBe("2026-11-14")
  })
})
