import { describe, expect, it } from "vitest"
import { isPaintedNeighborhood, pinPosition, spreadPins } from "./map-pins"

describe("map pin positions", () => {
  it("places a known neighborhood near its painted centroid", () => {
    const pin = pinPosition({ id: "listing-1", neighborhood: "Inman Park", city: "Atlanta" })
    expect(pin.x).toBeGreaterThanOrEqual(51)
    expect(pin.x).toBeLessThanOrEqual(59)
    expect(pin.y).toBeGreaterThanOrEqual(36)
    expect(pin.y).toBeLessThanOrEqual(44)
    expect(pin).not.toHaveProperty("latitude")
    expect(pin).not.toHaveProperty("longitude")
  })

  it("keeps two listings in the same neighborhood from stacking", () => {
    const first = pinPosition({ id: "listing-a", neighborhood: "Decatur", city: "Atlanta" })
    const second = pinPosition({ id: "listing-b", neighborhood: "Decatur", city: "Atlanta" })
    expect(first).not.toEqual(second)
    expect(pinPosition({ id: "listing-a", neighborhood: "Decatur", city: "Atlanta" })).toEqual(first)
  })

  it("aliases East Atlanta onto the East ATL label and ignores unknown coordinates", () => {
    const alias = pinPosition({ id: "listing-east", neighborhood: "East Atlanta", city: "Atlanta" })
    const named = pinPosition({ id: "listing-east", neighborhood: "East ATL", city: "Atlanta" })
    expect(alias).toEqual(named)
    expect(isPaintedNeighborhood("East Atlanta Village")).toBe(true)
    expect(isPaintedNeighborhood("Hayes Valley")).toBe(false)
    const unknown = pinPosition({ id: "listing-unknown", neighborhood: "Hayes Valley", city: "San Francisco" })
    expect(unknown.x).toBeGreaterThanOrEqual(8)
    expect(unknown.x).toBeLessThanOrEqual(92)
    expect(unknown.y).toBeGreaterThanOrEqual(8)
    expect(unknown.y).toBeLessThanOrEqual(92)
  })
})

describe("spreading crowded pins", () => {
  const size = { width: 800, height: 600 }
  const crowd = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ id: index, ...pinPosition({ id: `listing-${index}`, neighborhood: "Buckhead", city: "Atlanta" }) }))
  const boxes = (pins: Array<{ x: number; y: number }>) =>
    pins.map(pin => ({ left: pin.x * 8 - 35, right: pin.x * 8 + 35, top: pin.y * 6 - 38, bottom: pin.y * 6 }))
  const clash = (a: ReturnType<typeof boxes>[number], b: ReturnType<typeof boxes>[number]) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

  it("leaves every pin free of the others and of the controls", () => {
    const controls = { left: 16, right: 784, top: 16, bottom: 110 }
    const placed = boxes(spreadPins(crowd(8), size, [controls]))
    expect(placed.length).toBeGreaterThan(4)
    placed.forEach((box, index) => {
      expect(clash(box, controls)).toBe(false)
      for (const other of placed.slice(index + 1)) expect(clash(box, other)).toBe(false)
    })
  })

  it("does not move a pin that is already free", () => {
    const pin = { x: 55, y: 60 }
    expect(spreadPins([pin], size, [])).toEqual([{ x: expect.closeTo(55), y: expect.closeTo(60) }])
  })

  it("leaves out what does not fit instead of moving it across town", () => {
    const pins = crowd(100)
    const placed = spreadPins(pins, size, [])
    expect(placed.length).toBeLessThan(100)
    for (const pin of placed) {
      const from = pins[pin.id]
      expect(Math.abs(pin.x - from.x)).toBeLessThanOrEqual(16.01)
      expect(Math.abs(pin.y - from.y)).toBeLessThanOrEqual(20.01)
    }
  })
})
