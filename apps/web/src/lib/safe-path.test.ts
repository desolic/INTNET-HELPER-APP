import { describe, expect, it } from 'vitest'
import { safeInternalPath } from './safe-path'

const ORIGIN = 'https://app.example'

describe('safeInternalPath', () => {
  it('lässt Pfade dieser App durch, mit Abfrage und Anker', () => {
    expect(safeInternalPath('/helfer/schichten', ORIGIN)).toBe('/helfer/schichten')
    expect(safeInternalPath('/helfer/schichten?tag=fr#abend', ORIGIN)).toBe('/helfer/schichten?tag=fr#abend')
    expect(safeInternalPath('/', ORIGIN)).toBe('/')
  })

  it('macht aus einer vollständigen Adresse dieser App den Pfad', () => {
    expect(safeInternalPath(`${ORIGIN}/helfer/qr`, ORIGIN)).toBe('/helfer/qr')
  })

  it.each([
    ['vollständige fremde Adresse', 'https://example.org/fremd'],
    ['zwei Schrägstriche', '//example.org/fremd'],
    ['Backslash nach dem Schrägstrich', '/\\example.org/fremd'],
    ['zwei Backslashes', '\\\\example.org/fremd'],
    ['Tab zwischen den Schrägstrichen', '/\t/example.org/fremd'],
    ['Zeilenumbruch zwischen den Schrägstrichen', '/\n/example.org/fremd'],
    ['anderes Protokoll auf demselben Host', 'http://app.example/helfer'],
    ['anderer Port', 'https://app.example:8443/helfer'],
    ['Skript-Adresse', 'javascript:alert(1)'],
    ['Daten-Adresse', 'data:text/html,<p>x</p>'],
  ])('ersetzt fremde Ziele durch den Ersatzpfad: %s', (_name, target) => {
    // Gegenprobe: Der URL-Parser liest jedes dieser Ziele als Adresse außerhalb der App.
    expect(new URL(target, ORIGIN).origin).not.toBe(ORIGIN)
    expect(safeInternalPath(target, ORIGIN)).toBe('/helfer')
  })

  it.each([
    ['Punkt-Segment', '/.//example.org/fremd'],
    ['zwei Punkte', '/..//example.org/fremd'],
    ['kodierter Punkt', '/%2e//example.org/fremd'],
    ['Punkt-Segmente nach einem Pfad der App', '/helfer/..//example.org/fremd'],
    ['Backslashes nach dem Punkt', '/.\\\\example.org/fremd'],
    ['vollständige Adresse dieser App', `${ORIGIN}//example.org/fremd`],
  ])('ersetzt auch Ziele, deren Pfad allein eine fremde Adresse ergibt: %s', (_name, target) => {
    // Gegenprobe: Die Origin ist die eigene, erst der Pfad für sich gelesen führt aus der App.
    const url = new URL(target, ORIGIN)
    expect(url.origin).toBe(ORIGIN)
    expect(new URL(url.pathname, ORIGIN).origin).not.toBe(ORIGIN)
    expect(safeInternalPath(target, ORIGIN)).toBe('/helfer')
  })

  it('nimmt den Ersatzpfad, wenn kein Ziel angegeben ist', () => {
    expect(safeInternalPath(undefined, ORIGIN)).toBe('/helfer')
    expect(safeInternalPath(null, ORIGIN)).toBe('/helfer')
    expect(safeInternalPath('', ORIGIN)).toBe('/helfer')
    expect(safeInternalPath(null, ORIGIN, '/')).toBe('/')
  })

  it('gilt auch für eine Origin mit Port', () => {
    const local = 'http://localhost:3000'
    expect(safeInternalPath('/helfer/profil', local)).toBe('/helfer/profil')
    expect(safeInternalPath('/\\example.org/fremd', local)).toBe('/helfer')
  })
})
