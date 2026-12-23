import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import de from './de.json'

// Weitere Sprachen (zuerst Englisch, LH-NF-07): eine Datei en.json mit denselben Schlüsseln anlegen und hier eintragen.
export const resources = { de: { translation: de } } as const

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    resources: (typeof resources)['de']
  }
}

void i18n.use(initReactI18next).init({
  resources,
  lng: 'de',
  fallbackLng: 'de',
  interpolation: { escapeValue: false },
  returnNull: false,
})

export default i18n
