import { describe, expect, it } from 'vitest'
import { isPdf, pageScale, pdfProblem } from './pdf'

describe('plans as a PDF', () => {
  it('knows a PDF by its type or its name', () => {
    expect(isPdf({ type: 'application/pdf', name: 'plan' })).toBe(true)
    // Some phones and file managers give no type.
    expect(isPdf({ type: '', name: 'Unit B2.PDF' })).toBe(true)
    expect(isPdf({ type: 'image/png', name: 'plan.png' })).toBe(false)
  })

  it('draws small and large pages at the same size', () => {
    for (const [w, h] of [[595, 842], [842, 595], [3370, 2384]]) expect(Math.max(w, h) * pageScale(w, h, 2400)).toBeCloseTo(2400)
  })

  it('says why a PDF does not open', () => {
    expect(pdfProblem(Object.assign(new Error('No password given'), { name: 'PasswordException' }))).toContain('password')
    expect(pdfProblem(new Error('Invalid PDF structure'))).toContain('could not be opened')
  })
})
