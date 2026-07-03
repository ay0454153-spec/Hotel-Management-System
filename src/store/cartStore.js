import { create } from 'zustand'

export const useCartStore = create((set, get) => ({
  items: [],
  tableId: null,
  orderId: null,
  tableName: '',

  setTable: (tableId, tableName) => set({ tableId, tableName }),
  setOrderId: (orderId) => set({ orderId }),

  addItem: (menuItem) => {
    const { items } = get()
    const existing = items.find(i => i.menu_item_id === menuItem.id)
    if (existing) {
      set({ items: items.map(i => i.menu_item_id === menuItem.id ? { ...i, quantity: i.quantity + 1 } : i) })
    } else {
      set({
        items: [...items, {
          menu_item_id: menuItem.id,
          name: menuItem.name,
          unit_price: menuItem.price,
          quantity: 1,
          notes: '',
        }]
      })
    }
  },

  updateQty: (menu_item_id, qty) => {
    const { items } = get()
    if (qty <= 0) {
      set({ items: items.filter(i => i.menu_item_id !== menu_item_id) })
    } else {
      set({ items: items.map(i => i.menu_item_id === menu_item_id ? { ...i, quantity: qty } : i) })
    }
  },

  removeItem: (menu_item_id) => {
    set({ items: get().items.filter(i => i.menu_item_id !== menu_item_id) })
  },

  clearCart: () => set({ items: [], tableId: null, orderId: null, tableName: '' }),

  get subtotal() {
    return get().items.reduce((s, i) => s + i.unit_price * i.quantity, 0)
  },
}))
