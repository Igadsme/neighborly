import { afterEach } from "vitest"
import { clearSession } from "./api/session"
import { resetSaved } from "./lib/saved"

// The saved list and the sign-in outlive a screen on purpose, so they have to be
// cleared between tests.
afterEach(() => {
  resetSaved()
  clearSession()
})
