import { crc32 } from 'node:zlib'

/**
 * Removes everything from an uploaded photo that is not needed to draw it.
 *
 * Phones store the exact GPS position, the time and the device inside every
 * photo, and a listing photo is usually taken at home. The picture itself is
 * copied byte for byte, so nothing is recompressed.
 *
 * Each format keeps an allow-list of parts, so a kind of metadata nobody
 * thought of is dropped rather than published. The one value read out of the
 * old metadata is the rotation, without which phone photos appear sideways.
 */
export class DamagedImageError extends Error {}

export function stripPhotoMetadata(image: Buffer, contentType: string): Buffer {
  switch (contentType) {
    case 'image/jpeg':
      return stripJpeg(image)
    case 'image/png':
      return stripPng(image)
    case 'image/webp':
      return stripWebp(image)
    case 'image/gif':
      return stripGif(image)
    default:
      throw new DamagedImageError(`Unsupported image type ${contentType}`)
  }
}

/** A bounds-checked slice: a length field that lies is a damaged file. */
function take(image: Buffer, start: number, length: number): Buffer {
  if (start + length > image.length) throw new DamagedImageError('The image ends too early')
  return image.subarray(start, start + length)
}

// ------------------------------------------------------------------- rotation

const EXIF_PREFIX = Buffer.from('Exif\0\0', 'latin1')
const ORIENTATION_TAG = 0x0112

/** The rotation stored in an EXIF block, or undefined when it is upright. */
function readOrientation(exif: Buffer): number | undefined {
  const tiff = startsWith(exif, EXIF_PREFIX) ? exif.subarray(EXIF_PREFIX.length) : exif
  if (tiff.length < 8) return undefined
  const order = tiff.toString('latin1', 0, 2)
  if (order !== 'II' && order !== 'MM') return undefined
  const u16 = (at: number) => (order === 'II' ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at))
  const directory = order === 'II' ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4)
  if (directory + 2 > tiff.length) return undefined
  const entries = u16(directory)
  for (let index = 0; index < entries; index++) {
    const entry = directory + 2 + index * 12
    if (entry + 12 > tiff.length) return undefined
    if (u16(entry) !== ORIENTATION_TAG) continue
    const value = u16(entry + 8)
    return value >= 2 && value <= 8 ? value : undefined
  }
  return undefined
}

/** A new EXIF block that holds the rotation and nothing else. */
function orientationOnly(orientation: number): Buffer {
  const tiff = Buffer.alloc(26)
  tiff.write('MM', 0, 'latin1')
  tiff.writeUInt16BE(42, 2)
  tiff.writeUInt32BE(8, 4) // the directory follows directly
  tiff.writeUInt16BE(1, 8) // one entry
  tiff.writeUInt16BE(ORIENTATION_TAG, 10)
  tiff.writeUInt16BE(3, 12) // unsigned short
  tiff.writeUInt32BE(1, 14)
  tiff.writeUInt16BE(orientation, 18)
  return tiff
}

function startsWith(data: Buffer, prefix: Buffer | string): boolean {
  const expected = typeof prefix === 'string' ? Buffer.from(prefix, 'latin1') : prefix
  return data.subarray(0, expected.length).equals(expected)
}

// ----------------------------------------------------------------------- JPEG

function jpegSegment(marker: number, payload: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0])
  head.writeUInt16BE(payload.length + 2, 2)
  return Buffer.concat([head, payload])
}

function stripJpeg(image: Buffer): Buffer {
  const parts: Buffer[] = [take(image, 0, 2)]
  let at = 2
  let scanned = false
  let rotated = false

  for (;;) {
    if (at >= image.length && scanned) break // cut off after the picture data
    if (take(image, at, 1)[0] !== 0xff) throw new DamagedImageError('Expected a JPEG marker')
    while (take(image, at + 1, 1)[0] === 0xff) at++ // fill bytes
    const marker = image[at + 1]
    // The first end marker ends the picture. Phones append more after it,
    // such as a second photo with its own GPS position.
    if (marker === 0xd9) break

    const length = take(image, at + 2, 2).readUInt16BE(0)
    if (length < 2) throw new DamagedImageError('Bad JPEG segment length')
    const payload = take(image, at + 4, length - 2)
    at += 2 + length

    if (marker === 0xe0) {
      // JFIF header without its thumbnail.
      if (startsWith(payload, 'JFIF\0') && payload.length >= 14) {
        parts.push(jpegSegment(marker, Buffer.concat([payload.subarray(0, 12), Buffer.alloc(2)])))
      }
    } else if (marker === 0xe1) {
      const orientation = startsWith(payload, EXIF_PREFIX) ? readOrientation(payload) : undefined
      if (orientation && !rotated) {
        parts.push(jpegSegment(marker, Buffer.concat([EXIF_PREFIX, orientationOnly(orientation)])))
        rotated = true
      }
    } else if (marker === 0xe2) {
      if (startsWith(payload, 'ICC_PROFILE\0')) parts.push(jpegSegment(marker, payload))
    } else if (marker === 0xee) {
      if (startsWith(payload, 'Adobe')) parts.push(jpegSegment(marker, payload.subarray(0, 12)))
    } else if ((marker >= 0xc0 && marker <= 0xcf) || (marker >= 0xda && marker <= 0xdf)) {
      parts.push(jpegSegment(marker, payload))
    }

    if (marker === 0xda) {
      const start = at
      while (at < image.length && !(image[at] === 0xff && endsScan(image[at + 1]))) at++
      parts.push(image.subarray(start, at))
      scanned = true
    }
  }

  if (!scanned) throw new DamagedImageError('The JPEG holds no picture')
  parts.push(Buffer.from([0xff, 0xd9]))
  return Buffer.concat(parts)
}

/** Inside picture data, FF 00 is a plain FF byte and FF D0 to D7 are restarts. */
function endsScan(next: number | undefined): boolean {
  return next !== undefined && next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)
}

// ------------------------------------------------------------------------ PNG

const PNG_CHUNKS = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'sBIT', 'bKGD', 'pHYs',
  'acTL', 'fcTL', 'fdAT'
])

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const chunk = Buffer.alloc(body.length + 8)
  chunk.writeUInt32BE(data.length, 0)
  body.copy(chunk, 4)
  chunk.writeUInt32BE(crc32(body), body.length + 4)
  return chunk
}

function stripPng(image: Buffer): Buffer {
  const parts: Buffer[] = [take(image, 0, 8)]
  let at = 8
  for (;;) {
    const length = take(image, at, 8).readUInt32BE(0)
    const type = image.toString('latin1', at + 4, at + 8)
    const chunk = take(image, at, length + 12)
    at += chunk.length
    if (PNG_CHUNKS.has(type)) parts.push(chunk)
    if (type === 'eXIf') {
      const orientation = readOrientation(chunk.subarray(8, 8 + length))
      if (orientation) parts.push(pngChunk('eXIf', orientationOnly(orientation)))
    }
    if (type === 'IEND') return Buffer.concat(parts)
  }
}

// ----------------------------------------------------------------------- WebP

const WEBP_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP'])
const WEBP_FRAME_CHUNKS = new Set(['VP8 ', 'VP8L', 'ALPH'])
const WEBP_HAS_EXIF = 0x08
const WEBP_HAS_XMP = 0x04

function riffChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.write(type, 0, 'latin1')
  head.writeUInt32LE(data.length, 4)
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)])
}

function riffChunks(data: Buffer): Array<{ type: string; data: Buffer }> {
  const chunks: Array<{ type: string; data: Buffer }> = []
  let at = 0
  while (at < data.length) {
    const length = take(data, at, 8).readUInt32LE(4)
    chunks.push({ type: data.toString('latin1', at, at + 4), data: take(data, at + 8, length) })
    at += 8 + length + (length % 2)
  }
  return chunks
}

function stripWebp(image: Buffer): Buffer {
  const size = take(image, 0, 12).readUInt32LE(4)
  if (size < 4) throw new DamagedImageError('Bad WebP length')
  const chunks = riffChunks(take(image, 12, size - 4))
  if (!chunks.some(chunk => ['VP8 ', 'VP8L', 'ANMF'].includes(chunk.type))) {
    throw new DamagedImageError('The WebP holds no picture')
  }
  const exif = chunks.find(chunk => chunk.type === 'EXIF')
  const orientation = exif && readOrientation(exif.data)

  const kept = chunks
    .filter(chunk => WEBP_CHUNKS.has(chunk.type))
    .map(({ type, data }) => {
      if (type === 'VP8X') {
        const header = Buffer.from(take(data, 0, 10))
        header[0] &= ~(WEBP_HAS_EXIF | WEBP_HAS_XMP)
        if (orientation) header[0] |= WEBP_HAS_EXIF
        return riffChunk(type, header)
      }
      if (type === 'ANMF') {
        // An animation frame is a 16-byte header followed by its own chunks.
        const frame = riffChunks(data.subarray(16)).filter(chunk => WEBP_FRAME_CHUNKS.has(chunk.type))
        return riffChunk(type, Buffer.concat([take(data, 0, 16), ...frame.map(c => riffChunk(c.type, c.data))]))
      }
      return riffChunk(type, data)
    })
  if (orientation) kept.push(riffChunk('EXIF', orientationOnly(orientation)))
  return riffChunk('RIFF', Buffer.concat([Buffer.from('WEBP', 'latin1'), ...kept]))
}

// ------------------------------------------------------------------------ GIF

function stripGif(image: Buffer): Buffer {
  const colorTable = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 0x07) + 1) : 0)
  /** Position just after a run of length-prefixed blocks. */
  const skipBlocks = (from: number) => {
    let at = from
    for (;;) {
      const length = take(image, at, 1)[0]
      at += 1 + length
      if (length === 0) return at
    }
  }

  let at = 13 + colorTable(take(image, 0, 13)[10])
  const parts: Buffer[] = [take(image, 0, at)]
  let pictures = 0
  for (;;) {
    const kind = take(image, at, 1)[0]
    if (kind === 0x3b) {
      if (pictures === 0) throw new DamagedImageError('The GIF holds no picture')
      return Buffer.concat([...parts, Buffer.from([0x3b])])
    }
    const start = at
    if (kind === 0x2c) {
      at = skipBlocks(at + 10 + colorTable(take(image, at, 10)[9]) + 1)
      parts.push(take(image, start, at - start))
      pictures++
    } else if (kind === 0x21) {
      const label = take(image, at, 2)[1]
      at = skipBlocks(at + 2)
      // Timing and transparency, and the block that makes an animation loop.
      const loops = label === 0xff && image.toString('latin1', start + 3, start + 14) === 'NETSCAPE2.0'
      if (label === 0xf9 || loops) parts.push(take(image, start, at - start))
    } else {
      throw new DamagedImageError('Unknown GIF block')
    }
  }
}
