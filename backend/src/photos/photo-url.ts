/** The path the API serves an uploaded photo at, or null for a stock photo id. */
export function uploadedPhotoUrl(objectKey: string | null | undefined): string | null {
  if (!objectKey) return null
  return /^(listings|housing|services|requests|avatars)\/[0-9a-f-]{36}\/[0-9A-Za-z-]+\.(jpg|png|webp|gif)$/.test(objectKey)
    ? `/api/v1/media/${objectKey}`
    : null
}

/** The stored key behind an uploaded photo's path, so a profile picture can be removed. */
export function objectKeyOfUrl(url: string | null | undefined): string | null {
  const key = url?.startsWith('/api/v1/media/') ? url.slice('/api/v1/media/'.length) : null
  return key && uploadedPhotoUrl(key) ? key : null
}
