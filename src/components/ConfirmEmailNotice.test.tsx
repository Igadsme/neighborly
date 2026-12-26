import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import App from "../App"
import { storeSession } from "../api/session"

let emailVerifiedAt: string | null

beforeEach(() => {
  emailVerifiedAt = null
  window.history.replaceState(null, "", "/saved")
  storeSession("test-token", "user-1")
  vi.stubGlobal("scrollTo", vi.fn())
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const me = { id: "user-1", email: "ada@example.com", emailVerifiedAt, profile: { firstName: "Ada", lastName: "Lovelace" } }
    return new Response(JSON.stringify(String(input).endsWith("/users/me") ? me : []), { status: 200 })
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const notice = () => screen.queryByRole("region", { name: "Confirm your email" })

describe("the confirm-your-email notice", () => {
  it("tells an unconfirmed member what they cannot do yet, and goes away once they confirm", async () => {
    render(<App />)
    const region = await screen.findByRole("region", { name: "Confirm your email" })
    expect(region.textContent).toContain("ada@example.com")
    expect(screen.getByRole("button", { name: "Send a new link" })).toBeTruthy()

    // They open the link in another tab and come back.
    emailVerifiedAt = "2026-12-26T00:00:00.000Z"
    window.dispatchEvent(new Event("focus"))
    await vi.waitFor(() => expect(notice()).toBeNull())
  })

  it("never shows for a confirmed member", async () => {
    emailVerifiedAt = "2026-12-26T00:00:00.000Z"
    render(<App />)
    await screen.findAllByRole("button", { name: "Post Listing" })
    expect(notice()).toBeNull()
  })
})
