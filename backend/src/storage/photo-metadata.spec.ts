import { DamagedImageError, stripPhotoMetadata } from './photo-metadata'
import { exifWithGps, gifBytes, jpegBytes, pngBytes, webpBytes, withHiddenData } from './testing/storage-fixtures'

const formats: Array<[string, Buffer]> = [
  ['image/jpeg', jpegBytes()],
  ['image/png', pngBytes()],
  ['image/webp', webpBytes()],
  ['image/gif', gifBytes()]
]

describe('stripPhotoMetadata', () => {
  it.each(formats)('removes every trace of hidden data from %s', (type, plain) => {
    const photo = withHiddenData(plain, type)
    expect(photo.includes('GPS-SECRET')).toBe(true)

    const cleaned = stripPhotoMetadata(photo, type)

    expect(cleaned.includes('GPS-SECRET')).toBe(false)
    expect(cleaned.equals(stripPhotoMetadata(plain, type))).toBe(true)
  })

  it.each(formats)('leaves a clean %s alone, and cleaning twice changes nothing', (type, plain) => {
    expect(stripPhotoMetadata(plain, type).equals(plain)).toBe(true)
    const once = stripPhotoMetadata(withHiddenData(plain, type, 6), type)
    expect(stripPhotoMetadata(once, type).equals(once)).toBe(true)
  })

  it.each(formats.slice(0, 3))('keeps the rotation of a %s taken sideways, and only that', (type, plain) => {
    const cleaned = stripPhotoMetadata(withHiddenData(plain, type, 6), type)
    const directory = cleaned.indexOf(Buffer.from('MM\0*', 'latin1')) + 8
    expect(cleaned.readUInt16BE(directory)).toBe(1)
    expect(cleaned.readUInt16BE(directory + 2)).toBe(0x0112)
    expect(cleaned.readUInt16BE(directory + 10)).toBe(6)
    expect(cleaned.includes('GPS-SECRET')).toBe(false)
  })

  it('drops a second photo stored after the end of a JPEG', () => {
    const photo = Buffer.concat([jpegBytes(), withHiddenData(jpegBytes(), 'image/jpeg')])
    expect(stripPhotoMetadata(photo, 'image/jpeg').equals(jpegBytes())).toBe(true)
  })

  it('only ever fails with DamagedImageError, however the file is broken', () => {
    let refused = 0
    for (const [type, plain] of formats) {
      const photo = withHiddenData(plain, type, 6)
      const attempts = [...photo.keys()].flatMap(at => {
        const flipped = Buffer.from(photo)
        flipped[at] ^= 0xff
        return [photo.subarray(0, at), flipped]
      })
      for (const attempt of attempts) {
        try {
          stripPhotoMetadata(attempt, type)
        } catch (error) {
          expect(error).toBeInstanceOf(DamagedImageError)
          refused++
        }
      }
    }
    expect(refused).toBeGreaterThan(0)
  })

  it('ignores rotation in an EXIF block that points outside itself', () => {
    const exif = exifWithGps(6)
    exif.writeUInt32LE(0xfffffff0, 4)
    const photo = withHiddenData(jpegBytes(), 'image/jpeg', 6, exif)
    expect(stripPhotoMetadata(photo, 'image/jpeg').equals(jpegBytes())).toBe(true)
  })
})
