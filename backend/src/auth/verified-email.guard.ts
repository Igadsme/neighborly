import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common'

export const EMAIL_NOT_VERIFIED = 'EMAIL_NOT_VERIFIED'

/**
 * Members confirm their email address before they can post or contact anyone.
 *
 * It runs after AuthGuard, which reads the account on every request, so a
 * member who has just used their link can post straight away. It covers the
 * ways into an exchange. Reading, saving, reporting, blocking, and getting out
 * of something already started stay open to everyone who is signed in.
 */
@Injectable()
export class VerifiedEmailGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<{ user?: { emailVerified?: boolean } }>()
    if (request.user?.emailVerified) return true
    throw new ForbiddenException({
      statusCode: 403,
      error: 'Forbidden',
      code: EMAIL_NOT_VERIFIED,
      message: 'Confirm your email address first. We sent you a link when you signed up.'
    })
  }
}
