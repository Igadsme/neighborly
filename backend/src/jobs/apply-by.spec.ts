import { applicationsCloseAt, applicationsOpen, calendarDay } from './apply-by'

describe('when applications for a job close', () => {
  it('reads the day the posting form sends, and the ways people wrote it before', () => {
    expect(calendarDay('2027-01-15')).toEqual({ year: 2027, month: 0, day: 15 })
    expect(calendarDay('1/15/2027')).toEqual({ year: 2027, month: 0, day: 15 })
    expect(calendarDay('January 15, 2027')).toEqual({ year: 2027, month: 0, day: 15 })
    expect(calendarDay('Jan 15th 2027')).toEqual({ year: 2027, month: 0, day: 15 })
  })

  it('never closes a job on text that names no full day', () => {
    for (const text of ['Rolling', 'Until filled', 'Jan 15', '2027-02-30', '', null, undefined]) {
      expect(calendarDay(text)).toBeNull()
      expect(applicationsOpen(text)).toBe(true)
    }
  })

  it('closes at the end of the day in Atlanta, in winter and in summer', () => {
    expect(applicationsCloseAt('2027-01-15')?.toISOString()).toBe('2027-01-16T05:00:00.000Z')
    expect(applicationsCloseAt('2027-07-15')?.toISOString()).toBe('2027-07-16T04:00:00.000Z')
  })

  it('takes applications all through the last day and refuses them after', () => {
    expect(applicationsOpen('2027-01-15', new Date('2027-01-16T04:59:59Z'))).toBe(true)
    expect(applicationsOpen('2027-01-15', new Date('2027-01-16T05:00:00Z'))).toBe(false)
  })
})
