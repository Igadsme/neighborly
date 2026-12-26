import { ArgumentsHost, Catch, HttpException, HttpStatus, ServiceUnavailableException } from '@nestjs/common'
import { BaseExceptionFilter } from '@nestjs/core'
import { captureException } from './logger'

type HeaderResponse = { setHeader?: (name: string, value: string) => void }

const RETRYABLE: number[] = [HttpStatus.TOO_MANY_REQUESTS, HttpStatus.SERVICE_UNAVAILABLE]

/** Copies `retryAfter` from a 429 or 503 body onto the Retry-After response header. */
export function applyRetryAfterHeader(exception: unknown, response: HeaderResponse) {
  if (!(exception instanceof HttpException) || !RETRYABLE.includes(exception.getStatus())) return
  if (typeof response.setHeader !== 'function') return
  const body = exception.getResponse()
  if (typeof body !== 'object' || body === null || !('retryAfter' in body)) return
  const retryAfter = Number((body as { retryAfter: unknown }).retryAfter)
  if (!Number.isFinite(retryAfter) || retryAfter <= 0) return
  response.setHeader('Retry-After', String(Math.max(1, Math.ceil(retryAfter))))
}

/**
 * No database connection came free in time. Nothing was written, so this is
 * "busy, try again" and not a fault in the request or in the code.
 */
export function isDatabaseBusy(exception: unknown) {
  const { code, message } = (exception ?? {}) as { code?: unknown; message?: unknown }
  return code === 'P2024' || (code === 'P2028' && String(message).includes('Unable to start a transaction'))
}

@Catch()
export class LoggingExceptionFilter extends BaseExceptionFilter {
  catch(cause: unknown, host: ArgumentsHost) {
    if (host.getType() !== 'http') return
    const exception = isDatabaseBusy(cause)
      ? new ServiceUnavailableException({ statusCode: 503, message: 'Neighborly is busy right now. Please try again in a moment.', retryAfter: 2 }, { cause })
      : cause
    const http = host.switchToHttp()
    applyRetryAfterHeader(exception, http.getResponse<HeaderResponse>())
    const status = exception instanceof HttpException ? exception.getStatus() : 500
    if (status >= 500) {
      const request = http.getRequest<{ originalUrl?: string; method?: string }>()
      captureException(cause, { method: request.method, path: request.originalUrl?.split('?')[0] })
    }
    super.catch(exception, host)
  }
}
