import { isDatabaseBusy, LoggingExceptionFilter } from './logging.filter'

const busy = Object.assign(new Error('Transaction API error: Unable to start a transaction in the given time.'), { code: 'P2028' })

function answerTo(cause: unknown) {
  const reply = jest.fn()
  const setHeader = jest.fn()
  const adapter = { reply, isHeadersSent: () => false, end: jest.fn() }
  const host = {
    getType: () => 'http',
    getArgByIndex: () => ({}),
    switchToHttp: () => ({ getResponse: () => ({ setHeader }), getRequest: () => ({ method: 'POST', originalUrl: '/api/v1/x' }) })
  }
  new LoggingExceptionFilter(adapter as never).catch(cause, host as never)
  return { status: reply.mock.calls[0][2], body: reply.mock.calls[0][1], setHeader }
}

describe('LoggingExceptionFilter', () => {
  beforeEach(() => jest.spyOn(console, 'log').mockImplementation(() => undefined))
  afterEach(() => jest.restoreAllMocks())

  it('says "busy, try again" when no database connection came free', () => {
    const { status, body, setHeader } = answerTo(busy)
    expect(status).toBe(503)
    expect(body.message).toContain('busy')
    expect(setHeader).toHaveBeenCalledWith('Retry-After', '2')
    expect(isDatabaseBusy(Object.assign(new Error('Timed out fetching a new connection'), { code: 'P2024' }))).toBe(true)
  })

  it('still reports every other failure as an error, without its details', () => {
    const { status, body } = answerTo(Object.assign(new Error('Transaction already closed: secret'), { code: 'P2028' }))
    expect(status).toBe(500)
    expect(JSON.stringify(body)).not.toContain('secret')
  })
})
