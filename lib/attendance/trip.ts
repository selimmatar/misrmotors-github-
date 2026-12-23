// Field workers' trip between the office and the place they press the link at (owner, 2026-12-23; spec
// docs/superpowers/specs/2026-12-23-attendance-trip-time-design.md). Pure: distances in a straight line, no maps service.

export interface Point {
  lat: number
  lng: number
}
export interface Place extends Point {
  /** the phone's GPS accuracy in metres, when it gave one */
  accuracy?: number | null
}
export interface TripRule {
  /** the office pin; null = trips are not worked out */
  office: Point | null
  baseMinutes: number
  perKm: number
  /** a press farther than this from the office is outside Cairo: the day is a full attended day (owner 2026-12-23) */
  outsideKm: number
}
export interface Trip {
  km: number
  minutes: number
}

/** The owner's pin (Midan Lebnan, Mohandessin), used until another is saved in Setup. */
export const OFFICE_DEFAULT: Point = { lat: 30.0579224, lng: 31.1902295 }
export const TRIP_DEFAULT = { baseMinutes: 15, perKm: 3 } as const
export const OUTSIDE_KM_DEFAULT = 40
/** a press this close to the office is at the office: no trip */
export const AT_OFFICE_KM = 0.3
/** a "left" this far from every "arrived" of the day is marked for the CEO */
export const SAME_PLACE_KM = 0.5
export const OVERTIME_FROM = 30
export const OVERTIME_STEP = 15

const rad = (d: number) => (d * Math.PI) / 180

/** Straight-line distance in km. */
export function distanceKm(a: Point, b: Point): number {
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Within the GPS accuracy (or `km`) of each other. */
export const near = (a: Place, b: Place, km: number) =>
  distanceKm(a, b) <= Math.max(km, (Number(a.accuracy) || 0) / 1000, (Number(b.accuracy) || 0) / 1000)

/** The trip between the office and a press; null when the press has no location or no office is set. */
export function tripOf(rule: TripRule, place: Place | null | undefined): Trip | null {
  if (!place || !rule.office) return null
  if (near(place, rule.office, AT_OFFICE_KM)) return { km: 0, minutes: 0 }
  const km = Math.round(distanceKm(place, rule.office) * 10) / 10
  return { km, minutes: Math.round(rule.baseMinutes + rule.perKm * km) }
}

/** Overtime as it is paid: in 15-minute steps, nothing under 30 minutes. */
export function overtimeSteps(minutes: number): number {
  return minutes < OVERTIME_FROM ? 0 : Math.floor(minutes / OVERTIME_STEP) * OVERTIME_STEP
}

/** A pin from what the CEO pastes: "lat,lng" or a Google Maps link that carries the numbers. */
export function parseOffice(text: string): Point | null {
  let s = String(text ?? "")
  try {
    s = decodeURIComponent(s)
  } catch {
    // keep it as typed
  }
  for (const m of s.matchAll(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/g)) {
    const lat = Number(m[1])
    const lng = Number(m[2])
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng }
  }
  return null
}

/** The trip formula as kept in Setup: "base,perKm,outsideKm" (e.g. "15,3,40"; saved before the outside-Cairo rule:
 *  "15,3" → outside from 40 km); anything else → the default. */
export function parseFormula(text: string | null | undefined): Omit<TripRule, "office"> {
  const m = String(text ?? "").match(/^\s*(\d{1,3}(?:\.\d+)?)\s*,\s*(\d{1,2}(?:\.\d+)?)\s*(?:,\s*(\d{1,4}(?:\.\d+)?)\s*)?$/)
  return m
    ? { baseMinutes: Number(m[1]), perKm: Number(m[2]), outsideKm: m[3] ? Number(m[3]) : OUTSIDE_KM_DEFAULT }
    : { ...TRIP_DEFAULT, outsideKm: OUTSIDE_KM_DEFAULT }
}

/** The rule from the two Setup values (missing office → the owner's pin). */
export function tripRule(office: string | null | undefined, formula: string | null | undefined): TripRule {
  return { office: (office && parseOffice(office)) || OFFICE_DEFAULT, ...parseFormula(formula) }
}
