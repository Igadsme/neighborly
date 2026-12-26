import { UnsupportedMediaTypeException } from '@nestjs/common'
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { randomUUID } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { StorageService, storageConfig } from '../storage.service'

/**
 * Storage tests run only when the runner script provides a disposable MinIO.
 * The helper refuses a non-loopback endpoint for the same reason the
 * database helper does: an integration run must never touch shared infra.
 */
export function testStorageConfig() {
  const endpoint = process.env.NEIGHBORLY_TEST_S3_ENDPOINT
  if (!endpoint) {
    throw new Error(
      'NEIGHBORLY_TEST_S3_ENDPOINT is not set. Run storage tests through scripts/run-storage-tests.sh, which starts a disposable MinIO container.'
    )
  }
  const host = new URL(endpoint).hostname
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
    throw new Error(`Refusing to run storage tests against a non-loopback endpoint: ${host}`)
  }
  return {
    endpoint,
    bucket: process.env.NEIGHBORLY_TEST_S3_BUCKET ?? 'neighborly-m4-media',
    accessKeyId: process.env.NEIGHBORLY_TEST_S3_ACCESS_KEY ?? 'neighborly-m4-local',
    secretAccessKey: process.env.NEIGHBORLY_TEST_S3_SECRET_KEY ?? 'neighborly-m4-local-only'
  }
}

export function storageServiceForTest(): StorageService {
  const config = testStorageConfig()
  process.env.S3_ENDPOINT = config.endpoint
  process.env.S3_BUCKET = config.bucket
  process.env.S3_ACCESS_KEY = config.accessKeyId
  process.env.S3_SECRET_KEY = config.secretAccessKey
  const service = new StorageService()
  // Re-read config after the environment is populated.
  Object.assign(service as unknown as Record<string, unknown>, { config: storageConfig() })
  return service
}

export function rawS3Client() {
  const config = testStorageConfig()
  return new S3Client({
    region: 'us-east-1',
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey }
  })
}

export async function readStoredObject(objectKey: string): Promise<Buffer> {
  const config = testStorageConfig()
  const result = await rawS3Client().send(
    new GetObjectCommand({ Bucket: config.bucket, Key: objectKey })
  )
  const bytes = await result.Body?.transformToByteArray()
  if (!bytes) throw new Error('object body was empty')
  return Buffer.from(bytes)
}

// ---------------------------------------------------------------- test images

/** Smallest valid PNG, built so the bytes are real rather than a stub. */
export function pngBytes(): Buffer {
  return Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  )
}

/** Smallest valid JPEG. */
export function jpegBytes(): Buffer {
  return Buffer.from(
    '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
    'base64'
  )
}

export function webpBytes(): Buffer {
  return Buffer.from(
    'UklGRh4AAABXRUJQVlA4TBEAAAAvAUAAAAdQqCIXpf+BiOh/AAA=',
    'base64'
  )
}

export function gifBytes(): Buffer {
  return Buffer.from('R0lGODdhAgACAIEAAMhQKAAAAAAAAAAAACwAAAAAAgACAAAIBgABCAQQEAA7', 'base64')
}

/** A real PDF header: must never be accepted as an image. */
export function pdfBytes(): Buffer {
  return Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from('1 0 obj\n<<>>\nendobj\n')])
}

/** A PNG signature followed by an executable header. */
export function polyglotBytes(): Buffer {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('MZ\u0090\u0000\u0003\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000')
  ])
}

export { UnsupportedMediaTypeException, randomUUID }

/** A little-endian EXIF block like a phone writes: rotation, then a GPS block. */
export function exifWithGps(orientation = 1): Buffer {
  const tiff = Buffer.alloc(38)
  tiff.write('II*\0', 0, 'latin1')
  tiff.writeUInt32LE(8, 4)
  tiff.writeUInt16LE(2, 8)
  tiff.writeUInt16LE(0x0112, 10)
  tiff.writeUInt16LE(3, 12)
  tiff.writeUInt32LE(1, 14)
  tiff.writeUInt16LE(orientation, 18)
  tiff.writeUInt16LE(0x8825, 22) // GPS position
  tiff.writeUInt16LE(4, 24)
  tiff.writeUInt32LE(1, 26)
  tiff.writeUInt32LE(38, 30)
  return Buffer.concat([tiff, Buffer.from('GPS-SECRET 33.7490 N 84.3880 W')])
}

/** The same picture with hidden data in every place its format allows. */
export function withHiddenData(plain: Buffer, type: string, orientation = 1, exif = exifWithGps(orientation)): Buffer {
  const secret = Buffer.from('GPS-SECRET')
  if (type === 'image/jpeg') {
    const segment = (marker: number, data: Buffer) => {
      const head = Buffer.from([0xff, marker, 0, 0])
      head.writeUInt16BE(data.length + 2, 2)
      return Buffer.concat([head, data])
    }
    return Buffer.concat([
      plain.subarray(0, 2),
      segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), exif])),
      segment(0xe1, Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'), secret])),
      segment(0xed, secret),
      segment(0xfe, secret),
      plain.subarray(2),
      secret
    ])
  }
  if (type === 'image/png') {
    const chunk = (name: string, data: Buffer) => {
      const body = Buffer.concat([Buffer.from(name, 'latin1'), data])
      const size = Buffer.alloc(4)
      size.writeUInt32BE(data.length)
      const sum = Buffer.alloc(4)
      sum.writeUInt32BE(crc32(body))
      return Buffer.concat([size, body, sum])
    }
    const afterHeader = 33
    return Buffer.concat([
      plain.subarray(0, afterHeader),
      chunk('eXIf', exif),
      chunk('tEXt', secret),
      chunk('iTXt', secret),
      plain.subarray(afterHeader),
      secret
    ])
  }
  if (type === 'image/webp') {
    const chunk = (name: string, data: Buffer) => {
      const head = Buffer.alloc(8)
      head.write(name, 0, 'latin1')
      head.writeUInt32LE(data.length, 4)
      return Buffer.concat([head, data, Buffer.alloc(data.length % 2)])
    }
    const body = Buffer.concat([plain.subarray(8), chunk('EXIF', exif), chunk('XMP ', secret)])
    return Buffer.concat([chunk('RIFF', body), secret])
  }
  // GIF: a comment block before the end marker, and bytes after it.
  const comment = Buffer.concat([Buffer.from([0x21, 0xfe, secret.length]), secret, Buffer.from([0])])
  return Buffer.concat([plain.subarray(0, -1), comment, Buffer.from([0x3b]), secret])
}
