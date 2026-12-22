import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Card } from '../components/ui'
import { isIos, isStandalone, useInstallPrompt } from './install'

const KEY = 'roa.installHintDismissed'

function readDismissed(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

/** Hinweis, die App auf den Home-Bildschirm zu legen. Auf iOS Voraussetzung für Push. */
export function InstallHint() {
  const { t } = useTranslation()
  const { canPrompt, prompt } = useInstallPrompt()
  const [dismissed, setDismissed] = useState(readDismissed)
  if (dismissed || isStandalone()) return null
  const ios = isIos()
  if (!ios && !canPrompt) return null
  const dismiss = () => {
    try {
      localStorage.setItem(KEY, '1')
    } catch {
      // Speicher nicht verfügbar, z. B. im privaten Modus: Hinweis nur für diese Sitzung ausblenden.
    }
    setDismissed(true)
  }
  return (
    <Card>
      <h2>{t('install.title')}</h2>
      <p>{ios ? t('install.ios') : t('install.android')}</p>
      <div className="row">
        {!ios && <Button onClick={() => void prompt()}>{t('install.androidButton')}</Button>}
        <Button variant="ghost" onClick={dismiss}>
          {t('install.dismiss')}
        </Button>
      </div>
    </Card>
  )
}
