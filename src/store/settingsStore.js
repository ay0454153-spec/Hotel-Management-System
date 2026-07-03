import { create } from 'zustand'

export const useSettingsStore = create((set, get) => ({
  settings: {},
  loaded: false,

  loadSettings: async () => {
    try {
      const s = await window.api.settings.getAll()
      set({ settings: s, loaded: true })
    } catch (e) {
      console.error('Failed to load settings:', e)
    }
  },

  getSetting: (key, fallback = '') => {
    return get().settings[key] ?? fallback
  },

  currency: () => get().settings['currency_symbol'] ?? '₹',
  restaurantName: () => get().settings['restaurant_name'] ?? 'Restaurant',
  foodGst: () => parseFloat(get().settings['food_gst_percent'] ?? '5'),
  liquorGst: () => parseFloat(get().settings['liquor_gst_percent'] ?? '28'),
}))
