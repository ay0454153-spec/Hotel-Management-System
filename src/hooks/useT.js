import { useLangStore } from '../store/langStore'
import { translations } from '../translations'

export function useT() {
  const lang = useLangStore((state) => state.lang)
  
  const t = (key) => {
    const keys = key.split('.')
    let value = translations[lang]
    for (const k of keys) {
      value = value?.[k]
    }
    return value || key
  }
  
  return t
}
