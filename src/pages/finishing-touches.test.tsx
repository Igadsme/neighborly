import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Community from "./Community"
import PhotoPicker, { uploadEach } from "../components/PhotoPicker"
import { Avatar } from "../components/ui"
import { housingCard } from "../lib/verticals"
import { storeSession } from "../api/session"

/**
 * Milestone 25: Post Listing opens the event and lost and found forms
 * directly, photos are checked before they upload, and uploaded photos
 * are shown from the path the API serves them at.
 */
function json(body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }))
}

beforeEach(() => {
  storeSession("test-token", "user-1")
  vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes("/users/me")) return json({ id: "user-1", email: "bo@example.com", profile: { firstName: "Bo" } })
    return json([])
  }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
})

describe("posting an event or a lost and found item from Post Listing", () => {
  it("opens the event form, not just the feed", async () => {
    render(<Community query="tab=events&new=event" viewerId="user-1" onNavigate={() => undefined} />)
    expect(await screen.findByRole("dialog", { name: "Create an event" })).toBeTruthy()
    expect(screen.getByLabelText("Title")).toBeTruthy()
  })

  it("opens the lost and found form, not just the feed", async () => {
    render(<Community query="tab=lost_found&new=lost_found" viewerId="user-1" onNavigate={() => undefined} />)
    expect(await screen.findByRole("dialog", { name: "Post lost or found" })).toBeTruthy()
  })

  it("opens no form when the link only names a tab", async () => {
    render(<Community query="tab=events" viewerId="user-1" onNavigate={() => undefined} />)
    await screen.findByText(/Community events/)
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})

function Picker({ max }: { max: number }) {
  const [files, setFiles] = useState<File[]>([])
  return <PhotoPicker label="Photos" max={max} files={files} onChange={setFiles} />
}

const png = (name: string, bytes = 4) => new File([new Uint8Array(bytes)], name, { type: "image/png" })

describe("PhotoPicker", () => {
  it("keeps photos, refuses other files and large files, and says why", () => {
    render(<Picker max={2} />)
    const input = screen.getByLabelText("Photos")
    fireEvent.change(input, { target: { files: [png("front.png"), new File(["x"], "notes.txt", { type: "text/plain" })] } })
    expect(screen.getByRole("button", { name: "Remove front.png" })).toBeTruthy()
    expect(screen.getByText("notes.txt is not a JPEG, PNG or WebP photo.")).toBeTruthy()

    const big = png("huge.png")
    Object.defineProperty(big, "size", { value: 6 * 1024 * 1024 })
    fireEvent.change(input, { target: { files: [big] } })
    expect(screen.getByText("huge.png is larger than 5 MB.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Remove huge.png" })).toBeNull()
  })

  it("stops at the number of photos that fit", () => {
    render(<Picker max={1} />)
    fireEvent.change(screen.getByLabelText("Photos"), { target: { files: [png("a.png"), png("b.png")] } })
    expect(screen.getByRole("button", { name: "Remove a.png" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Remove b.png" })).toBeNull()
    expect(screen.getByText("Only one photo fits here.")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Remove a.png" }))
    expect(screen.queryByRole("button", { name: "Remove a.png" })).toBeNull()
  })

  it("uploads each photo and names the ones that failed", async () => {
    const upload = vi.fn(async (file: File) => {
      if (file.name === "bad.png") throw new Error("That file is not an image")
    })
    expect(await uploadEach([png("good.png")], upload)).toBeNull()
    const note = await uploadEach([png("good.png"), png("bad.png")], upload)
    expect(note).toMatch(/did not upload: bad\.png/)
    expect(note).not.toMatch(/good\.png/)
  })
})

describe("showing uploaded photos", () => {
  it("shows a profile picture from the path the API serves it at", () => {
    render(<Avatar src="/api/v1/media/avatars/u1/p1.png" name="Ada" />)
    const img = screen.getByRole("img") as HTMLImageElement
    expect(img.getAttribute("src")).toMatch(/\/api\/v1\/media\/avatars\/u1\/p1\.png$/)
  })

  it("uses an uploaded home photo's served path, and keeps stock photos as they are", () => {
    const card = housingCard({
      id: "h1",
      title: "Sunny 2BR",
      description: "Bright two-bedroom.",
      type: "Apartment",
      listingType: "rent",
      priceCents: 185000,
      priceUnit: "/mo",
      beds: 2,
      baths: 1,
      sqft: 920,
      neighborhood: "Inman Park",
      available: "Oct 1, 2026",
      lease: "12 months",
      pets: true,
      furnished: false,
      utilities: "Water included",
      verified: true,
      createdAt: "2026-09-22T12:00:00.000Z",
      owner: { id: "owner-1", profile: { displayName: "Ada L", firstName: "Ada", neighborhood: "Inman Park", city: "Atlanta" } },
      images: [
        { objectKey: "housing/u1/p1.png", url: "/api/v1/media/housing/u1/p1.png" },
        { objectKey: "photo-1560448204-e02f11c3d0e2" },
      ],
    })
    expect(card.images).toEqual(["/api/v1/media/housing/u1/p1.png", "photo-1560448204-e02f11c3d0e2"])
  })
})
