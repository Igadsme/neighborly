import { afterEach } from "vitest"
import { resetSaved } from "./lib/saved"

// The saved list outlives a screen on purpose, so it has to be cleared between tests.
afterEach(() => resetSaved())
