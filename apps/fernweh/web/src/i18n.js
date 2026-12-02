import { lang, t } from './kit/i18n.js'
import './i18n/settings.js'
import './i18n/markers.js'
import './i18n/filters.js'
import './i18n/map.js'
import './i18n/sharing.js'

// Fernweh's texts in the kit's way: t('settings.map'), German and English, one file per part of the
// app in i18n/. The language is the account's (main.js); before signing in, and on a shared map,
// the browser's.
export const browserLang = () => (/^de\b/i.test(globalThis.navigator?.language ?? '') ? 'de' : 'en')

export { lang, t }
