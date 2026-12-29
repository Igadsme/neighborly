import { Module } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { PrismaModule } from '../prisma/prisma.module'
import { AuthController } from './auth.controller'
import { AuthGuard } from './auth.guard'
import { AuthService } from './auth.service'
import { BetaInvitesController } from './beta-invites.controller'
import { BetaInvitesService } from './beta-invites.service'
import { CsrfGuard } from './csrf.guard'
import {
  ConsoleEmailSender,
  EMAIL_DELIVERY,
  EMAIL_SENDER,
  EmailDelivery,
  EmailSender,
  OutboxEmailSender,
  ResendEmailSender,
  buildDeliveryEmailSender,
} from './email-sender'
import { EmailOutboxWorker } from './email-outbox.worker'

/**
 * The email adapter is chosen once at startup. `outbox` is the default so
 * a fresh environment can complete a verification flow without wiring a
 * provider; see docs/EMAIL_DELIVERY.md.
 *
 * The factory receives already-constructed instances. Returning the class
 * itself would inject the constructor rather than an instance, leaving
 * `sender.send` undefined at the first send.
 */
function emailSenderFactory(
  outbox: OutboxEmailSender,
  console: ConsoleEmailSender,
  processEnv: NodeJS.ProcessEnv = process.env
): EmailSender {
  const sender = processEnv.EMAIL_SENDER
  if (sender === 'resend') {
    // Real transport via the Resend API. The provider key and from address come
    // from the environment; env validation refuses to boot this sender without
    // both, and refuses `console` in production. See docs/EMAIL_DELIVERY.md.
    return new ResendEmailSender(processEnv.RESEND_API_KEY ?? '', processEnv.EMAIL_FROM ?? '')
  }
  if (sender === 'console') {
    return console
  }
  return outbox
}

@Module({
  imports: [JwtModule.register({}), PrismaModule],
  controllers: [AuthController, BetaInvitesController],
  providers: [
    AuthService,
    BetaInvitesService,
    AuthGuard,
    CsrfGuard,
    OutboxEmailSender,
    ConsoleEmailSender,
    { provide: EMAIL_SENDER, useFactory: emailSenderFactory, inject: [OutboxEmailSender, ConsoleEmailSender] },
    {
      // Delivery transport for the email outbox drainer. The factory avoids
      // Nest DI for the provider primitives (API key, from address).
      provide: EMAIL_DELIVERY,
      useFactory: (): EmailDelivery => buildDeliveryEmailSender(),
    },
    EmailOutboxWorker
  ],
  exports: [AuthService, AuthGuard, CsrfGuard, JwtModule, EMAIL_SENDER, EMAIL_DELIVERY]
})
export class AuthModule {}