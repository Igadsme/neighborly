/**
 * Dev may call the local API when `VITE_API_URL` is unset. A production
 * build fails in Vite before this module is emitted without the variable,
 * and the localhost string is not part of that branch (`import.meta.env.DEV`
 * is false), so the shipped bundle does not fall back to localhost.
 */
const DEV_API_URL = import.meta.env.DEV ? "http://localhost:3000/api/v1" : ""
export const API_URL = (import.meta.env.VITE_API_URL || DEV_API_URL).replace(/\/$/, "")

/**
 * Uploaded photos come back as a path on the API's own origin, which is not
 * the page's origin whenever the two are served apart.
 */
export function mediaUrl(path: string): string {
  if (!path.startsWith("/")) return path
  try {
    return new URL(path, API_URL).href
  } catch {
    // A relative API base means both share an origin, so the path works as is.
    return path
  }
}
