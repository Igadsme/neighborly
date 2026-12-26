/**
 * Removes GPS positions and other hidden data from photos already in storage.
 *
 * New uploads are cleaned as they arrive. This is for photos stored before
 * that. It walks the bucket rather than the database, so a photo no listing
 * points at any more is cleaned too. The key, type and access of each object
 * stay the same, and the picture itself is not recompressed.
 *
 * The default run only counts. Run from backend/, or in the API image:
 *   pnpm photos:clean                                  # count
 *   pnpm photos:clean --execute                        # overwrite
 *   node dist/ops/clean-stored-photos.js --execute     # in the API image
 *
 * A bucket with versioning keeps the old copies: remove those separately.
 */
import { StorageService } from '../storage/storage.service'

export interface CleaningReport {
  checked: number
  withMetadata: number
  cleaned: number
  /** Keys that could not be read as an image. They are left as they are. */
  unreadable: string[]
}

export async function cleanStoredPhotos(storage: StorageService, execute: boolean): Promise<CleaningReport> {
  const report: CleaningReport = { checked: 0, withMetadata: 0, cleaned: 0, unreadable: [] }
  for await (const objectKey of storage.photoKeys()) {
    report.checked++
    const result = await storage.cleanStoredPhoto(objectKey, execute)
    if (result === 'unreadable') report.unreadable.push(objectKey)
    if (result === 'has-metadata' || result === 'cleaned') report.withMetadata++
    if (result === 'cleaned') report.cleaned++
  }
  return report
}

async function main() {
  const execute = process.argv.includes('--execute')
  const report = await cleanStoredPhotos(new StorageService(), execute)
  console.log(`Photos checked: ${report.checked}`)
  console.log(`With hidden data: ${report.withMetadata}`)
  console.log(execute ? `Cleaned: ${report.cleaned}` : 'Nothing was changed. Add --execute to clean them.')
  if (report.unreadable.length > 0) {
    console.error(`Could not be read, so check these by hand:\n${report.unreadable.join('\n')}`)
    process.exitCode = 1
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
