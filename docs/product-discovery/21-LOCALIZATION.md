# 21 — Localization (i18n)

**Confidence:** High (verified against `src/translations.js`, `src/store/langStore.js`, `src/hooks/useT.js`)

> Source: `src/translations.js`, `src/store/langStore.js:1-30`, `src/hooks/useT.js`, `src/screens/Settings.jsx`

---

## 1. Supported languages

| Code | Language | Status |
|---|---|---|
| `en` | English | VERIFIED (default) |
| `mr` | Marathi | VERIFIED |

**NOT FOUND:** Hindi, Gujarati, Tamil, Telugu, Kannada, Bengali, or any other language.

---

## 2. Language storage

> Source: `src/store/langStore.js:9`

```javascript
const STORAGE_KEY = 'samindra-lang'
```

- Stored in `localStorage` under key `samindra-lang`
- Default: `'en'`
- Persists across app restarts
- Toggle switches between `'en'` and `'mr'`

---

## 3. Language store (Zustand)

> Source: `src/store/langStore.js:1-30`

```javascript
export const useLangStore = create((set, get) => ({
  lang: localStorage.getItem(STORAGE_KEY) || 'en',

  setLang: (lang) => {
    localStorage.setItem(STORAGE_KEY, lang)
    set({ lang })
  },

  toggleLang: () => {
    const current = get().lang
    const newLang = current === 'en' ? 'mr' : 'en'
    localStorage.setItem(STORAGE_KEY, newLang)
    set({ lang: newLang })
  }
}))
```

---

## 4. Translation hook

> Source: `src/hooks/useT.js`

```javascript
export function useT() {
  const { lang } = useLangStore()
  return (key) => {
    const translations = lang === 'mr' ? mrTranslations : enTranslations
    return translations[key] || key  // Fallback to key if not found
  }
}
```

### Usage in components
```javascript
const t = useT()
return <h1>{t('dashboard')}</h1>
```

---

## 5. Translation coverage

> Source: `src/translations.js`

### Verified translated UI elements
- Navigation: Dashboard, Tables, Menu, Kitchen, Bar, Khata, Reports, Users, Settings, Backup, Excise, Support, Diagnostics, Documentation
- Actions: Add, Edit, Delete, Save, Cancel, Confirm, Close, Print, Export, Search, Filter
- Common: Today, Yesterday, Total, Subtotal, Discount, Tax, Grand Total, Payment, Cash, UPI, Card, Khata
- Roles: Owner, Manager, Cashier, Kitchen, Bar
- Status: Available, Occupied, Billing, Reserved, Pending, Collected, Active, Inactive
- Messages: Success, Error, Warning, Loading, No data

### Coverage assessment
- **High coverage** for navigation, common actions, and POS terms
- **Medium coverage** for settings labels and error messages
- **Low coverage** for some advanced features (excise terms may be English-only)

---

## 6. Language toggle UI

> Source: `src/components/TopBar.jsx`

- Globe icon button in TopBar
- Click toggles between English and Marathi
- No dropdown — direct toggle
- Current language indicated by icon state

---

## 7. Marathi translation examples

> Source: `src/translations.js`

| English key | Marathi translation |
|---|---|
| dashboard | डॅशबोर्ड |
| tables | टेबल्स |
| menu | मेनू |
| kitchen | स्वयंपाकघर |
| bar | बार |
| reports | अहवाल |
| settings | सेटिंग्ज |
| total | एकूण |
| subtotal | उपएकूण |
| discount | सूट |
| cash | रोख |
| payment | पेमेंट |

---

## 8. What is NOT supported

| Feature | Status |
|---|---|
| Hindi | NOT FOUND |
| Other Indian languages | NOT FOUND |
| RTL (right-to-left) languages | NOT FOUND |
| Date/time localization | NOT FOUND (uses system locale) |
| Currency localization | NOT FOUND (₹ hardcoded as default, configurable in settings) |
| Number formatting localization | NOT FOUND |
| Auto-detect system language | NOT FOUND (defaults to English) |
| Translation management UI | NOT FOUND (code-level only) |
| Missing translation alerts | NOT FOUND (falls back to key) |

---

## 9. Marketing implications

- **Target market:** Maharashtra and Marathi-speaking regions (Mumbai, Pune, Nashik, Nagpur, Aurangabad)
- **Bilingual advantage:** English + Marathi covers both educated operators and Marathi-preferring staff
- **Limitation:** Not suitable for non-Marathi, non-English-speaking regions without adding translations
- **Extensibility:** Adding a new language requires:
  1. Adding translations to `src/translations.js`
  2. Updating `langStore.js` to support the new code
  3. Updating the toggle UI (currently binary en/mr)

---

## Confidence

| Rule | Confidence |
|---|---|
| English + Marathi only | High |
| Toggle in TopBar | High |
| Persisted in localStorage | High |
| Fallback to key if translation missing | High |
| No Hindi or other languages | High |
| High coverage for POS terms | High |
