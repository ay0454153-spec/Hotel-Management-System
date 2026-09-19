import React from 'react'
import { Plus } from 'lucide-react'
import { Modal } from '../Modal'
import { fmtPrice, getVariationStockLeft } from './posUtils'

// Brand variation modal — pick size, shows counter stock left.
export function LiquorVariationModal({ variationModal, onClose, localCart, onAddToCart, currency }) {
  return (
    <Modal
      isOpen={!!variationModal}
      onClose={onClose}
      title={variationModal?.brandName || ''}
      size="sm"
    >
      <div className="space-y-2 py-1">
        {(variationModal?.items || []).map(item => {
          const inOrder = localCart.find(i => i.menu_item_id === item.id)
          const left = getVariationStockLeft(item)
          const outOfStock = left !== null && left <= 0
          const noPrice = !item.price || Number(item.price) <= 0
          // noPrice = hard block. outOfStock = warning only — stock records
          // may be stale; sale allowed, counter stock may go negative.
          const disabled = noPrice
          return (
            <button
              key={item.id}
              disabled={disabled}
              onClick={() => onAddToCart(item)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg border transition-all ${
                disabled
                  ? 'bg-gray-50 border-gray-200 opacity-60 cursor-not-allowed'
                  : inOrder
                    ? 'bg-emerald-50 border-emerald-400 hover:bg-emerald-100'
                    : `bg-white border-gray-200 hover:border-amber-300 hover:bg-amber-50 ${outOfStock ? 'opacity-60' : ''}`
              }`}
            >
              <div className="text-left">
                <div className="text-sm font-bold text-gray-900">
                  {item.peg_size_ml ? `${item.peg_size_ml}ml` : 'Bottle'}
                </div>
                {noPrice ? (
                  <div className="text-[10px] font-bold mt-0.5 text-gray-500">NO PRICE</div>
                ) : left !== null && (
                  <div className={`text-[10px] font-bold mt-0.5 ${outOfStock ? 'text-red-600' : left <= 5 ? 'text-amber-600' : 'text-emerald-600'}`}>
                    {outOfStock ? 'OUT OF STOCK' : `${left} LEFT`}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-sm font-extrabold ${noPrice ? 'text-gray-400' : 'text-amber-600'}`}>{fmtPrice(item.price, currency)}</span>
                {inOrder && (
                  <span className="w-5 h-5 bg-red-500 rounded-full flex items-center justify-center text-[10px] font-bold text-white">
                    {inOrder.quantity}
                  </span>
                )}
                <Plus className="w-4 h-4 text-gray-400" />
              </div>
            </button>
          )
        })}
      </div>
    </Modal>
  )
}
