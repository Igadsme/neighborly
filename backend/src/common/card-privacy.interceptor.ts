import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { mergeMap, type Observable } from 'rxjs'
import { PrismaService } from '../prisma/prisma.service'

type Card = { id: string; profile: { neighborhood?: string | null; city?: string | null } }

/**
 * Applies "Show my neighborhood" and "Show my city" to every person card.
 *
 * `publicUserSelect` puts a small card on listings, offers, comments, and the
 * rest. The passport already followed these choices, but the cards did not. It
 * is done once, on the way out, so a new screen cannot forget it.
 */
@Injectable()
export class CardPrivacyInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle()
    const viewerId = context.switchToHttp().getRequest<{ user?: { id?: string } }>().user?.id
    return next.handle().pipe(
      mergeMap(async body => {
        const cards = collectCards(body).filter(card => card.id !== viewerId)
        if (cards.length === 0) return body
        const hidden = await this.prisma.passportPrivacySettings.findMany({
          where: {
            userId: { in: [...new Set(cards.map(card => card.id))] },
            OR: [{ showNeighborhood: false }, { showCity: false }]
          },
          select: { userId: true, showNeighborhood: true, showCity: true }
        })
        const choices = new Map(hidden.map(row => [row.userId, row]))
        for (const card of cards) {
          const choice = choices.get(card.id)
          if (choice?.showNeighborhood === false && 'neighborhood' in card.profile) card.profile.neighborhood = null
          if (choice?.showCity === false && 'city' in card.profile) card.profile.city = null
        }
        return body
      })
    )
  }
}

/** Every `{ id, profile: { neighborhood | city } }` anywhere in a response. */
export function collectCards(body: unknown): Card[] {
  const cards: Card[] = []
  const queue: unknown[] = [body]
  while (queue.length > 0) {
    const value = queue.pop()
    if (Array.isArray(value)) {
      queue.push(...value)
      continue
    }
    if (!isPlainObject(value)) continue
    const profile = value.profile
    if (typeof value.id === 'string' && isPlainObject(profile) && ('neighborhood' in profile || 'city' in profile)) {
      if (profile.neighborhood || profile.city) cards.push(value as Card)
    }
    queue.push(...Object.values(value))
  }
  return cards
}

/** Dates, decimals, and streams are left alone. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}
