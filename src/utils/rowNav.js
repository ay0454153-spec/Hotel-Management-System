// Shared keyboard-nav highlight bands — one yellow stripe, everywhere.
// ROW_BAND paints the band with CELL shadows (not tr borders) so it works
// identically in border-collapse and border-separate tables. TILE_BAND is
// for bordered cards/tiles, INSET_BAND for borderless grid rows.
// Same amber, same weight — the operator learns it once.

export const ROW_BAND =
  'bg-amber-200/90 ' +
  '[&>td]:shadow-[inset_0_3px_0_0_#f59e0b,inset_0_-3px_0_0_#f59e0b] ' +
  '[&>td:first-child]:shadow-[inset_5px_0_0_0_#f59e0b,inset_0_3px_0_0_#f59e0b,inset_0_-3px_0_0_#f59e0b]'

export const TILE_BAND =
  'ring-[3px] ring-amber-500 border-amber-500 bg-amber-100/80 shadow-md'

export const INSET_BAND =
  'ring-[3px] ring-inset ring-amber-500 bg-amber-200/80'
