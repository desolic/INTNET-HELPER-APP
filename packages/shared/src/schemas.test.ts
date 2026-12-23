import { describe, expect, it } from 'vitest'
import { MAX_SHIFT_MINUTES } from './constants.js'
import { profileUpdateSchema, registerSchema, shiftSchema } from './schemas.js'

const base = { areaId: 1, capacity: 3, startsAt: '2027-08-13T14:00:00.000Z' }
const endAfter = (minutes: number) => new Date(Date.parse(base.startsAt) + minutes * 60_000).toISOString()

describe('shiftSchema', () => {
  it('erlaubt Schichten bis 2 Stunden (LH-F-17)', () => {
    expect(MAX_SHIFT_MINUTES).toBe(120)
    expect(shiftSchema.safeParse({ ...base, endsAt: endAfter(120) }).success).toBe(true)
    expect(shiftSchema.safeParse({ ...base, endsAt: endAfter(30) }).success).toBe(true)
  })

  it('lehnt längere Schichten und Schichten ohne Dauer ab', () => {
    const tooLong = shiftSchema.safeParse({ ...base, endsAt: endAfter(121) })
    expect(tooLong.success).toBe(false)
    expect(tooLong.error?.issues[0]?.path).toEqual(['endsAt'])
    expect(shiftSchema.safeParse({ ...base, endsAt: base.startsAt }).success).toBe(false)
  })
})

describe('Anzeigename', () => {
  const name = (displayName: string) => profileUpdateSchema.safeParse({ displayName })

  it('nimmt einzeilige Namen an, auch mit Umlauten, Bindestrich und Leerzeichen', () => {
    expect(name('Alex').success).toBe(true)
    expect(name('Jörg-Mæve Ó Súilleabháin').success).toBe(true)
    expect(name('  Alex  ').data?.displayName).toBe('Alex')
  })

  it('lehnt Zeilenumbrüche, Tabulatoren und andere Steuerzeichen im Namen ab', () => {
    for (const bad of [
      'Alex\nzweite Zeile',
      'Alex\r\nB',
      'Alex\tB',
      'Alex\u0000B',
      'Alex\u0085B',
      'Alex\u2028B',
      'A\u2029B',
    ]) {
      const result = name(bad)
      expect(result.success, JSON.stringify(bad)).toBe(false)
      expect(result.error?.issues[0]?.path).toEqual(['displayName'])
    }
  })

  it('gilt auch bei der Registrierung', () => {
    const input = {
      email: 'person@example.org',
      password: 'ein-langes-passwort',
      displayName: 'Alex',
      phone: '+49 151 0000000',
      tshirtSize: 'M',
      birthYear: new Date().getUTCFullYear() - 30,
      acceptPrivacy: true,
    }
    expect(registerSchema.safeParse(input).success).toBe(true)
    expect(registerSchema.safeParse({ ...input, displayName: 'Alex\nB' }).success).toBe(false)
  })
})
