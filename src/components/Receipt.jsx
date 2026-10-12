import React from 'react'

const Receipt = ({ bill, paperWidth = '80mm' }) => {
  const colWidth = paperWidth === '58mm' ? '48mm' : '68mm'

  return (
    <div id="thermal-receipt" style={{
      width: colWidth,
      fontFamily: 'monospace',
      fontSize: paperWidth === '58mm' ? '10px' : '12px',
      padding: '4px 4px 4px 0',
      color: '#000',
      background: '#fff',
    }}>

      {/* HEADER */}
      <div style={{textAlign:'center', marginBottom:'8px'}}>
        <div style={{fontSize:'14px', fontWeight:'700',
          textTransform:'uppercase'}}>
          {bill.restaurant_name}
        </div>
        {bill.restaurant_address && (
          <div style={{fontSize:'10px', marginTop:'2px'}}>
            {bill.restaurant_address}
          </div>
        )}
        {bill.restaurant_phone && (
          <div style={{fontSize:'10px'}}>
            Ph: {bill.restaurant_phone}
          </div>
        )}
        {bill.restaurant_gstin && (
          <div style={{fontSize:'10px'}}>
            GSTIN: {bill.restaurant_gstin}
          </div>
        )}
      </div>

      {/* DIVIDER */}
      <div style={{borderTop:'1px dashed #000',
        margin:'4px 0'}} />

      {/* BILL INFO */}
      <div style={{fontSize:'11px', marginBottom:'4px'}}>
        <div style={{display:'flex',
          justifyContent:'space-between'}}>
          <span>Bill No:</span>
          <span style={{fontWeight:'700'}}>
            {bill.bill_number}
          </span>
        </div>
        <div style={{display:'flex',
          justifyContent:'space-between'}}>
          <span>Table:</span>
          <span>{bill.table_number || 'Takeaway'}</span>
        </div>
        <div style={{display:'flex',
          justifyContent:'space-between'}}>
          <span>Date:</span>
          <span>
            {new Date(bill.paid_at || new Date()).toLocaleString('en-IN',{
              day:'2-digit', month:'2-digit', year:'numeric',
              hour:'2-digit', minute:'2-digit', hour12:true
            })}
          </span>
        </div>
        <div style={{display:'flex',
          justifyContent:'space-between'}}>
          <span>Cashier:</span>
          <span>{bill.cashier_name}</span>
        </div>
      </div>

      {/* DIVIDER */}
      <div style={{borderTop:'1px dashed #000',
        margin:'4px 0'}} />

      {/* ITEMS HEADER */}
      <div style={{display:'flex', fontSize:'10px',
        fontWeight:'700', marginBottom:'2px'}}>
        <span style={{flex:'1'}}>Item</span>
        <span style={{width:'25px', textAlign:'center'}}>
          Qty
        </span>
        <span style={{width:'35px', textAlign:'right'}}>
          Rate
        </span>
        <span style={{width:'40px', textAlign:'right'}}>
          Amt
        </span>
      </div>
      <div style={{borderTop:'1px solid #000',
        margin:'2px 0'}} />

      {/* ITEMS — a * marks a hand-priced line; rate cell shows was→now */}
      {(bill.items || []).map((item, i) => {
        const ovr = !!item.price_overridden && item.original_price != null
        return (
          <div key={i} style={{display:'flex',
            fontSize:'10px', marginBottom:'1px'}}>
            <span style={{flex:'1', wordBreak:'break-word'}}>
              {ovr ? '*' : ''}{item.item_name}
            </span>
            <span style={{width:'25px', textAlign:'center',
              flexShrink:0}}>
              {item.quantity}
            </span>
            <span style={{width:'35px', textAlign:'right',
              flexShrink:0}}>
              {ovr ? (
                <span>
                  <span style={{textDecoration:'line-through', opacity:.6}}>{Number(item.original_price).toFixed(0)}</span>
                  →{Number(item.unit_price).toFixed(0)}
                </span>
              ) : Number(item.unit_price).toFixed(0)}
            </span>
            <span style={{width:'40px', textAlign:'right',
              flexShrink:0}}>
              {Number(item.total).toFixed(0)}
            </span>
          </div>
        )
      })}
      {(bill.items || []).some(i => !!i.price_overridden) && (
        <div style={{fontSize:'9px', marginTop:'2px'}}>* rate changed from list price</div>
      )}

      {/* DIVIDER */}
      <div style={{borderTop:'1px solid #000',
        margin:'4px 0'}} />

      {/* TOTALS */}
      <div style={{fontSize:'11px'}}>
        <div style={{display:'flex',
          justifyContent:'space-between'}}>
          <span>Subtotal</span>
          <span>Rs.{Number(bill.subtotal).toFixed(2)}</span>
        </div>

        {bill.food_subtotal > 0 && (
          <div style={{display:'flex',
            justifyContent:'space-between',
            fontSize:'10px', color:'#333'}}>
            <span>  Food GST ({bill.food_gst_percent}%)</span>
            <span>
              Rs.{Number(bill.food_gst_amount).toFixed(2)}
            </span>
          </div>
        )}

        {bill.liquor_subtotal > 0 &&
          bill.liquor_excise_percent > 0 && (
          <div style={{display:'flex',
            justifyContent:'space-between',
            fontSize:'10px', color:'#333'}}>
            <span>
              Liquor Excise ({bill.liquor_excise_percent}%)
            </span>
            <span>
              Rs.{Number(bill.liquor_excise_amount).toFixed(2)}
            </span>
          </div>
        )}

        {bill.discount_amount > 0 && (
          <div style={{display:'flex',
            justifyContent:'space-between'}}>
            <span>Discount</span>
            <span>
              -Rs.{Number(bill.discount_amount).toFixed(2)}
            </span>
          </div>
        )}

        <div style={{display:'flex',
          justifyContent:'space-between',
          fontWeight:'700', fontSize:'14px',
          borderTop:'1px solid #000',
          marginTop:'4px', paddingTop:'4px'}}>
          <span>TOTAL</span>
          <span>Rs.{Number(bill.grand_total).toFixed(2)}</span>
        </div>

        <div style={{display:'flex',
          justifyContent:'space-between', fontSize:'11px'}}>
          <span>Payment</span>
          <span style={{textTransform:'uppercase',
            fontWeight:'600'}}>
            {bill.payment_method}
          </span>
        </div>
      </div>

      {/* DIVIDER */}
      <div style={{borderTop:'1px dashed #000',
        margin:'6px 0'}} />

      {/* FOOTER */}
      <div style={{textAlign:'center', fontSize:'10px',
        marginBottom:'8px'}}>
        <div>Thank you for visiting!</div>
        <div style={{marginTop:'2px'}}>
          Powered by HotelBarDost POS
        </div>
      </div>

    </div>
  )
}

export default Receipt
