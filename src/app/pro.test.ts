import { describe, expect, it } from 'vitest'
import { accountLicense, canUse, PRO, setLicenseVerifier, verifyLicense, watermarked, type License } from './pro'

const lic: License = { key: 'K', plan: 'pro', checkedAt: '2026-11-07' }

describe('Pro', () => {
  it('watermarks free exports only', () => {
    expect(watermarked(null)).toBe(true)
    expect(watermarked(lic)).toBe(false)
  })

  it('opens every feature until checkout is live, then only for Pro', () => {
    const live = PRO.checkoutLive
    try {
      PRO.checkoutLive = false
      expect(canUse('render', null)).toBe(true)
      PRO.checkoutLive = true
      expect(canUse('render', null)).toBe(false)
      expect(canUse('dxf', lic)).toBe(true)
    } finally { PRO.checkoutLive = live }
  })

  it('rejects keys until a payment provider is plugged in', async () => {
    await expect(verifyLicense('abc')).rejects.toThrow(/isn't live yet/)
    await expect(verifyLicense('  ')).rejects.toThrow(/Paste/)
    setLicenseVerifier(async (k) => ({ ...lic, key: k }))
    await expect(verifyLicense(' abc ')).resolves.toMatchObject({ key: 'abc' })
  })

  it('comes with an account while its subscription is active', () => {
    const at = (days: number) => new Date(Date.now() + days * 864e5).toISOString()
    expect(watermarked(accountLicense({ status: 'active', renews_at: null }))).toBe(false)
    expect(watermarked(accountLicense({ status: 'active', renews_at: at(1) }))).toBe(false)
    expect(accountLicense({ status: 'active', renews_at: at(-1) })).toBeNull()
    expect(accountLicense({ status: 'canceled', renews_at: null })).toBeNull()
    expect(accountLicense(null)).toBeNull()
  })
})
