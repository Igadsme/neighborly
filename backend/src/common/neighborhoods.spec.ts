import { centerFor, coarsen, locationForEdit, locationForPost, NEIGHBORHOOD_CENTERS } from './neighborhoods'

function members(neighborhood: string | null, showNeighborhood = true) {
  return {
    profile: { findUnique: jest.fn(async () => ({ neighborhood })) },
    passportPrivacySettings: { findUnique: jest.fn(async () => ({ showNeighborhood })) }
  } as never
}

const INMAN_PARK = { latitude: 33.76, longitude: -84.35 }
const CITY = { latitude: 33.75, longitude: -84.39 }
const UNKNOWN = { latitude: null, longitude: null }

describe('approximate locations', () => {
  it('keeps every center at two decimals, so none points at a building', () => {
    for (const row of NEIGHBORHOOD_CENTERS) {
      expect(coarsen(row.latitude, row.longitude)).toEqual({ latitude: row.latitude, longitude: row.longitude })
    }
  })

  it.each([
    ['Inman Park', INMAN_PARK],
    ['inman park, Atlanta, GA', INMAN_PARK],
    ['West Midtown', { latitude: 33.79, longitude: -84.41 }],
    ['Atlanta, GA', CITY],
    ['Remote', null],
    ['Savannah', null],
    ['', null]
  ])('reads %p', (text, expected) => {
    expect(centerFor(text)).toEqual(expected)
  })

  it('rounds coordinates the caller sends', async () => {
    await expect(locationForPost(members(null), 'a', { latitude: 33.758123, longitude: -84.352987 })).resolves.toEqual(INMAN_PARK)
  })

  it('uses the neighborhood of the post, then of the author, then the city', async () => {
    await expect(locationForPost(members('Buckhead'), 'a', { neighborhood: 'Inman Park' })).resolves.toEqual(INMAN_PARK)
    await expect(locationForPost(members('Inman Park'), 'a', { city: 'Atlanta' })).resolves.toEqual(INMAN_PARK)
    await expect(locationForPost(members(null), 'a', {})).resolves.toEqual(CITY)
  })

  it('does not reveal a neighborhood the author hides', async () => {
    await expect(locationForPost(members('Inman Park', false), 'a', {})).resolves.toEqual(CITY)
  })

  it('places nothing outside the launch city', async () => {
    await expect(locationForPost(members('Inman Park'), 'a', { city: 'Savannah' })).resolves.toEqual(UNKNOWN)
  })

  it('moves a post only when the edit names a place', async () => {
    await expect(locationForEdit(members('Buckhead'), 'a', {})).resolves.toEqual({})
    await expect(locationForEdit(members('Buckhead'), 'a', { neighborhood: 'Inman Park' })).resolves.toEqual(INMAN_PARK)
  })
})
