import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Onboarding from "./Onboarding"
import Terms from "./legal/Terms"
import Privacy from "./legal/Privacy"
import Unsubscribe from "./notifications/Unsubscribe"
import BetaInvites from "./staff/BetaInvites"
import { parsePath, pathFor } from "../lib/paths"
import { storeSession } from "../api/session"

type Call = { method: string; url: string; body: Record<string, unknown> | undefined }
let calls: Call[] = []
let respond: (path: string, method: string) => { status?: number; body?: unknown } = () => ({ body: {} })

beforeEach(() => {
  calls = []
  respond = () => ({ body: {} })
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    const path = url.replace(/^https?:\/\/[^/]+/, "").replace(/^\/api\/v1/, "")
    calls.push({ method, url: path, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const reply = respond(path, method)
    return new Response(JSON.stringify(reply.body ?? {}), {
      status: reply.status ?? 200,
      headers: { "Content-Type": "application/json" },
    })
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const auth = { accessToken: "t", user: { id: "u1", email: "ada@example.com" } }

function fillSignUp() {
  fireEvent.click(screen.getByRole("button", { name: "Continue with email" }))
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "ada@example.com" } })
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Long-enough-2026" } })
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Ada Lovelace" } })
}

const register = () => calls.find((call) => call.url === "/auth/register")

describe("sign-up during the private beta", () => {
  it("asks for no invite code and no agreement while sign-up is open and the terms are drafts", async () => {
    respond = (path) => (path === "/auth/signup-config" ? { body: { signupMode: "open", termsVersion: null } } : { body: auth })
    render(<Onboarding onComplete={() => undefined} />)
    fillSignUp()
    expect(screen.queryByLabelText("Invite code")).toBeNull()
    expect(screen.queryByRole("checkbox")).toBeNull()
    expect(document.body.textContent).not.toMatch(/terms of service|privacy policy/i)
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }))
    await screen.findByRole("heading", { name: "Where do you live?" })
    expect(register()!.body).not.toHaveProperty("inviteCode")
    expect(register()!.body).not.toHaveProperty("acceptTerms")
  })

  it("needs the invite code in invite mode and sends it", async () => {
    respond = (path) => (path === "/auth/signup-config" ? { body: { signupMode: "invite", termsVersion: null } } : { body: auth })
    render(<Onboarding onComplete={() => undefined} />)
    fillSignUp()
    const code = await screen.findByLabelText("Invite code")
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }))
    expect((await screen.findByRole("alert")).textContent).toMatch(/invite code/i)
    expect(register()).toBeUndefined()
    fireEvent.change(code, { target: { value: "nb-abcd-efgh-jkmn" } })
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }))
    await screen.findByRole("heading", { name: "Where do you live?" })
    expect(register()!.body).toMatchObject({ inviteCode: "nb-abcd-efgh-jkmn" })
  })

  it("asks for agreement once a terms version is in effect, and sends that version", async () => {
    respond = (path) => (path === "/auth/signup-config" ? { body: { signupMode: "open", termsVersion: "2027-01-15" } } : { body: auth })
    render(<Onboarding onComplete={() => undefined} />)
    fillSignUp()
    const box = await screen.findByRole("checkbox", { name: /I agree to the Terms of Service and Privacy Policy/ })
    expect(screen.getByRole("link", { name: "Terms of Service" }).getAttribute("href")).toBe("/terms")
    expect(screen.getByRole("link", { name: "Privacy Policy" }).getAttribute("href")).toBe("/privacy")
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }))
    expect((await screen.findByRole("alert")).textContent).toMatch(/agree to the terms/i)
    fireEvent.click(box)
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }))
    await screen.findByRole("heading", { name: "Where do you live?" })
    expect(register()!.body).toMatchObject({ acceptTerms: true, termsVersion: "2027-01-15" })
  })

  it("shows the invite field if the server starts asking for one after the page loaded", async () => {
    let mode = "open"
    respond = (path) => {
      if (path === "/auth/signup-config") return { body: { signupMode: mode, termsVersion: null } }
      return { status: 403, body: { message: "Neighborly is invite-only right now. Enter your invite code." } }
    }
    render(<Onboarding onComplete={() => undefined} />)
    fillSignUp()
    await waitFor(() => expect(calls.some((call) => call.url === "/auth/signup-config")).toBe(true))
    mode = "invite"
    fireEvent.click(screen.getByRole("button", { name: /^Continue/ }))
    expect(await screen.findByLabelText("Invite code")).toBeTruthy()
  })
})

describe("draft legal pages", () => {
  it.each([
    ["Terms of Service", Terms],
    ["Privacy Policy", Privacy],
  ])("shows the %s as an unreviewed draft that is not in effect", (title, Page) => {
    render(<Page />)
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy()
    expect(screen.getByRole("note").textContent).toMatch(/not been reviewed by a lawyer and is not in effect/)
  })

  it("says nothing the app does not do", () => {
    render(<Privacy />)
    const text = document.body.textContent ?? ""
    expect(text).toMatch(/about two-thirds of a mile/)
    expect(text).toMatch(/do not take payments/)
  })
})

describe("unsubscribe page", () => {
  it("changes nothing until the button is pressed", async () => {
    respond = () => ({ body: { unsubscribed: true } })
    render(<Unsubscribe query="u=11111111-1111-4111-8111-111111111111&t=abc_-123" onNavigate={() => undefined} />)
    expect(calls).toHaveLength(0)
    fireEvent.click(screen.getByRole("button", { name: "Turn off notification emails" }))
    expect(await screen.findByText(/will not send you notification emails/)).toBeTruthy()
    expect(calls).toEqual([
      { method: "POST", url: "/email/unsubscribe?u=11111111-1111-4111-8111-111111111111&t=abc_-123", body: undefined },
    ])
  })

  it("explains a broken link instead of offering a button that cannot work", () => {
    render(<Unsubscribe query="u=only-half" onNavigate={() => undefined} />)
    expect(screen.queryByRole("button", { name: "Turn off notification emails" })).toBeNull()
    expect(screen.getByRole("alert").textContent).toMatch(/missing part of its address/)
  })
})

describe("staff beta invites", () => {
  beforeEach(() => storeSession("staff-token", "staff-1"))

  const row = {
    id: "i1",
    label: "Maple Street",
    maxUses: 3,
    uses: 1,
    expiresAt: null,
    revokedAt: null,
    createdAt: "2026-12-27T00:00:00.000Z",
    createdBy: { id: "staff-1", name: "Sam R." },
    status: "ACTIVE",
  }

  it("shows a new code once, lists invites without codes, and revokes one", async () => {
    let invites = [row]
    respond = (path, method) => {
      if (path === "/staff/invites" && method === "GET") return { body: { signupMode: "invite", invites } }
      if (path === "/staff/invites" && method === "POST") {
        const made = { ...row, id: "i2", label: "Oak Avenue", uses: 0, maxUses: 1 }
        invites = [made, ...invites]
        return { body: { ...made, code: "NB-ABCD-EFGH-JKMN" } }
      }
      if (path === "/staff/invites/i1/revoke") {
        invites = invites.map((invite) => (invite.id === "i1" ? { ...invite, status: "REVOKED" } : invite))
        return { body: {} }
      }
      return { body: {} }
    }
    render(<BetaInvites />)
    expect(await screen.findByText("Maple Street")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Make invite code" }))
    expect((await screen.findAllByRole("alert"))[0].textContent).toMatch(/who this invite is for/)

    fireEvent.change(screen.getByLabelText("Who it is for"), { target: { value: "Oak Avenue" } })
    fireEvent.click(screen.getByRole("button", { name: "Make invite code" }))
    expect(await screen.findByText("NB-ABCD-EFGH-JKMN")).toBeTruthy()
    expect(calls.find((call) => call.method === "POST" && call.url === "/staff/invites")!.body).toEqual({
      label: "Oak Avenue",
      maxUses: 1,
      expiresInDays: 14,
    })

    fireEvent.click(screen.getByRole("button", { name: "Revoke the invite for Maple Street" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Revoke the invite for Maple Street" })).toBeNull())
    expect(screen.getByText(/Revoked · used 1 of 3/)).toBeTruthy()
  })
})

describe("new addresses", () => {
  it.each([
    ["/terms", "terms"],
    ["/privacy", "privacy"],
    ["/staff/invites", "beta-invites"],
  ])("%s opens %s and back", (path, page) => {
    expect(parsePath(path).page).toBe(page)
    expect(pathFor(page)).toBe(path)
  })

  it("keeps the unsubscribe link's query for the page", () => {
    const parsed = parsePath("/unsubscribe?u=abc&t=def")
    expect(parsed).toMatchObject({ page: "unsubscribe", query: "u=abc&t=def" })
    expect(pathFor("unsubscribe", "u=abc&t=def")).toBe("/unsubscribe?u=abc&t=def")
  })
})
