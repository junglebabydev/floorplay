// Where the sun stands for a place, a day and a time, and what that means on the plan.
// The usual short formulas for the sun (as on Wikipedia, "Position of the Sun"): right to well under a degree, which is far finer than anyone can see in a room.
import type { P3 } from './light'

const RAD = Math.PI / 180, DAY = 86400000

export interface Place { name: string; lat: number; lon: number; /** Its time zone, as browsers name it. */ zone: string }

/** Big cities all over the world. The sun looks the same for a few hundred kilometres around. */
export const PLACES: Place[] = ([
  ['Amsterdam', 52.4, 4.9, 'Europe/Amsterdam'], ['Athens', 38, 23.7, 'Europe/Athens'], ['Auckland', -36.8, 174.8, 'Pacific/Auckland'], ['Bangkok', 13.8, 100.5, 'Asia/Bangkok'],
  ['Beijing', 39.9, 116.4, 'Asia/Shanghai'], ['Berlin', 52.5, 13.4, 'Europe/Berlin'], ['Bogotá', 4.7, -74.1, 'America/Bogota'], ['Buenos Aires', -34.6, -58.4, 'America/Argentina/Buenos_Aires'],
  ['Cairo', 30, 31.2, 'Africa/Cairo'], ['Cape Town', -33.9, 18.4, 'Africa/Johannesburg'], ['Chicago', 41.9, -87.6, 'America/Chicago'], ['Delhi', 28.6, 77.2, 'Asia/Kolkata'],
  ['Denver', 39.7, -105, 'America/Denver'], ['Dubai', 25.2, 55.3, 'Asia/Dubai'], ['George Town', 5.4, 100.3, 'Asia/Kuala_Lumpur'], ['Hanoi', 21, 105.8, 'Asia/Ho_Chi_Minh'], ['Ho Chi Minh City', 10.8, 106.7, 'Asia/Ho_Chi_Minh'],
  ['Hong Kong', 22.3, 114.2, 'Asia/Hong_Kong'], ['Istanbul', 41, 29, 'Europe/Istanbul'], ['Jakarta', -6.2, 106.8, 'Asia/Jakarta'], ['Johor Bahru', 1.5, 103.7, 'Asia/Kuala_Lumpur'],
  ['Kota Kinabalu', 6, 116.1, 'Asia/Kuching'], ['Kuala Lumpur', 3.1, 101.7, 'Asia/Kuala_Lumpur'], ['Kuching', 1.6, 110.3, 'Asia/Kuching'], ['Lagos', 6.5, 3.4, 'Africa/Lagos'],
  ['Lisbon', 38.7, -9.1, 'Europe/Lisbon'], ['London', 51.5, -0.1, 'Europe/London'], ['Los Angeles', 34.1, -118.2, 'America/Los_Angeles'], ['Madrid', 40.4, -3.7, 'Europe/Madrid'], ['Manila', 14.6, 121, 'Asia/Manila'],
  ['Melbourne', -37.8, 145, 'Australia/Melbourne'], ['Mexico City', 19.4, -99.1, 'America/Mexico_City'], ['Miami', 25.8, -80.2, 'America/New_York'], ['Mumbai', 19.1, 72.9, 'Asia/Kolkata'], ['Nairobi', -1.3, 36.8, 'Africa/Nairobi'],
  ['New York', 40.7, -74, 'America/New_York'], ['Paris', 48.9, 2.4, 'Europe/Paris'], ['Perth', -32, 115.9, 'Australia/Perth'], ['Riyadh', 24.7, 46.7, 'Asia/Riyadh'], ['Rome', 41.9, 12.5, 'Europe/Rome'],
  ['São Paulo', -23.6, -46.6, 'America/Sao_Paulo'], ['Seoul', 37.6, 127, 'Asia/Seoul'], ['Singapore', 1.35, 103.8, 'Asia/Singapore'], ['Stockholm', 59.3, 18.1, 'Europe/Stockholm'], ['Sydney', -33.9, 151.2, 'Australia/Sydney'],
  ['Taipei', 25, 121.6, 'Asia/Taipei'], ['Tokyo', 35.7, 139.7, 'Asia/Tokyo'], ['Toronto', 43.7, -79.4, 'America/Toronto'], ['Vancouver', 49.3, -123.1, 'America/Vancouver'], ['Warsaw', 52.2, 21, 'Europe/Warsaw'],
] as [string, number, number, string][]).map(([name, lat, lon, zone]) => ({ name, lat, lon, zone }))

/** The city that fits a time zone best: its namesake, or the first one there. */
export function placeForZone(zone: string): Place | undefined {
  const city = zone.split('/').pop()!.replace(/_/g, ' '), there = PLACES.filter((p) => p.zone === zone || (zone === 'Asia/Calcutta' && p.zone === 'Asia/Kolkata') || (zone === 'Asia/Saigon' && p.zone === 'Asia/Ho_Chi_Minh'))
  return there.find((p) => p.name === city) ?? there[0]
}

/** How far a time zone is ahead of UTC at some moment, in minutes. Knows summer time. */
function ahead(zone: string, at: number): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map((p) => [p.type, +p.value]))
  return Math.round((Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - at) / 60000)
}

/** The moment that clocks in a place show this many minutes after midnight on a day, written like 2026-06-21. */
export function momentAt(day: string, minutes: number, zone: string): number {
  const local = Date.parse(`${day}T00:00:00Z`) + minutes * 60000
  // Once more with the offset of that moment itself, for the days when clocks change.
  const guess = local - ahead(zone, local) * 60000
  return local - ahead(zone, guess) * 60000
}

export interface SunSpot { /** Degrees above the horizon. Below zero it is night. */ height: number; /** Degrees clockwise from north. */ bearing: number }

export function sunAt(moment: number, lat: number, lon: number): SunSpot {
  const d = (moment - Date.UTC(2000, 0, 1, 12)) / DAY
  const mean = (357.529 + 0.98560028 * d) * RAD, long = (280.459 + 0.98564736 * d + 1.915 * Math.sin(mean) + 0.02 * Math.sin(2 * mean)) * RAD, tilt = (23.439 - 0.00000036 * d) * RAD
  const right = Math.atan2(Math.cos(tilt) * Math.sin(long), Math.cos(long)), down = Math.asin(Math.sin(tilt) * Math.sin(long))
  const hour = ((280.46062 + 360.98564737 * d + lon) * RAD) - right, la = lat * RAD
  const height = Math.asin(Math.sin(la) * Math.sin(down) + Math.cos(la) * Math.cos(down) * Math.cos(hour))
  const bearing = Math.atan2(-Math.sin(hour), Math.tan(down) * Math.cos(la) - Math.sin(la) * Math.cos(hour))
  return { height: height / RAD, bearing: ((bearing / RAD) % 360 + 360) % 360 }
}

/** The direction to the sun on the plan, with y up. `north` is where north is: degrees clockwise from the top of the plan. */
export function sunVector({ height, bearing }: SunSpot, north: number): P3 {
  const b = (bearing + north) * RAD, h = height * RAD
  return [Math.sin(b) * Math.cos(h), Math.sin(h), -Math.cos(b) * Math.cos(h)]
}

/** When the sun comes up and goes down, in minutes after midnight. Null when it does not that day, as near the poles. */
export function sunHours(day: string, place: Place): { up: number; down: number } | null {
  const start = momentAt(day, 0, place.zone)
  // The top edge of the sun shows a little before its middle reaches the horizon, and the air bends its light.
  const lit = (m: number) => sunAt(start + m * 60000, place.lat, place.lon).height > -0.833
  let up: number | null = null, down: number | null = null
  for (let m = 1; m < 1440; m++) { const now = lit(m), was = lit(m - 1); if (now && !was) up ??= m; if (!now && was) down = m }
  return up != null && down != null ? { up, down } : null
}

export const clock = (minutes: number): string => {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440, h = Math.floor(m / 60)
  return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** How strong and how warm sunlight is: soft and orange when low, white when high, none at night. */
export function sunLook(height: number): { strength: number; color: string; /** Light from the sky. */ sky: number } {
  const k = Math.max(0, Math.min(1, height / 25)), warm = Math.pow(k, 0.6)
  const mix = (a: number, b: number) => Math.round(a + (b - a) * warm).toString(16).padStart(2, '0')
  return { strength: height <= 0 ? 0 : 0.35 + 0.65 * Math.sqrt(k), color: `#ff${mix(0x9a, 0xf6)}${mix(0x4d, 0xe8)}`, sky: Math.max(0.28, Math.min(1, 0.5 + height / 40)) }
}
