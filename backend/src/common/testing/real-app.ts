import { INestApplication, ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import { AppModule } from '../../app.module'
import { StorageService } from '../../storage/storage.service'

/** The smallest valid PNG: one transparent pixel. */
export const TEST_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

/**
 * The whole application on a real port and a real database, with the same
 * prefix and validation as `main.ts`. Only object storage is replaced: it has
 * its own suite, and here it just has to accept a photo.
 */
export async function bootRealApi(): Promise<{ app: INestApplication; baseUrl: string }> {
  const app = await NestFactory.create(AppModule, { logger: ['error'] })
  app.setGlobalPrefix('api/v1')
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  const stored = { objectKey: 'listings/matrix/photo.png', contentType: 'image/png', size: TEST_PNG.length, width: 1, height: 1 }
  Object.assign(app.get(StorageService), {
    isConfigured: () => true,
    exists: async () => true,
    putListingImage: async () => stored,
    putEvidence: async () => stored,
    putPostPhoto: async (kind: string, ownerId: string) => ({
      ...stored,
      objectKey: `${kind}/${ownerId}/00000000-0000-4000-8000-000000000000.png`
    }),
    get: async () => ({ body: TEST_PNG, contentType: 'image/png' }),
    remove: async () => undefined,
    removeMany: async () => undefined
  })
  await app.listen(0, '127.0.0.1')
  return { app, baseUrl: await app.getUrl() }
}

export async function bearer(app: INestApplication, person: { id: string; email: string }) {
  const token = await app.get(JwtService).signAsync({ sub: person.id, email: person.email }, { secret: process.env.JWT_SECRET })
  return `Bearer ${token}`
}
