// READ-ONLY local smoke: every screen's core data on the live deepali DB
const fs = require('fs')
const path = require('path')
const initSqlJs = require('sql.js')
const DB = path.join(process.env.APPDATA, 'samindra', 'clients', 'hotel-deepali', 'samindra.db')
initSqlJs().then(SQL => {
  const db = new SQL.Database(fs.readFileSync(DB))
  const all = (s, p = []) => { const st = db.prepare(s); st.bind(p); const o = []; while (st.step()) o.push(st.getAsObject()); st.free(); return o }
  const one = (s, p = []) => all(s, p)[0]
  const has = (t) => { try { db.exec(`SELECT 1 FROM ${t} LIMIT 1`); return true } catch { return false } }
  const n = (t) => one(`SELECT COUNT(*) n FROM ${t}`)?.n

  console.log('== MENU ITEMS SCREEN ==')
  console.log('items:', JSON.stringify(all('SELECT COUNT(*) n, SUM(is_available) av, SUM(CASE WHEN price<=0 THEN 1 ELSE 0 END) noprice FROM menu_items')))
  console.log('join sample:', JSON.stringify(all("SELECT m.name, c.name cat, i.name inv FROM menu_items m LEFT JOIN categories c ON c.id=m.category_id LEFT JOIN inventory_items i ON i.id=m.inventory_item_id WHERE m.is_available=1 LIMIT 3")))
  console.log('unpriced available:', JSON.stringify(one('SELECT COUNT(*) n FROM menu_items WHERE is_available=1 AND (price IS NULL OR price<=0)')))

  console.log('== POS ==')
  console.log('tables:', JSON.stringify(all('SELECT COUNT(*) n, SUM(CASE WHEN status!=\'inactive\' THEN 1 ELSE 0 END) live FROM tables')))
  console.log('orders open:', JSON.stringify(all("SELECT status, COUNT(*) n FROM orders GROUP BY status")))
  console.log('bills today:', JSON.stringify(all("SELECT COUNT(*) n FROM bills WHERE date(paid_at)=date('now','localtime')")))
  const oCols = all('PRAGMA table_info(orders)').map(x => x.name)
  console.log('orders cols:', oCols.join(','))

  console.log('== BAR STOCK ==')
  console.log('liquor SKUs:', JSON.stringify(all('SELECT COUNT(*) n, SUM(CASE WHEN counter_stock>0 THEN 1 ELSE 0 END) oncounter, SUM(CASE WHEN current_stock>0 THEN 1 ELSE 0 END) instock FROM inventory_items WHERE is_liquor=1')))
  console.log('bottles counter-stock but no menu link:', JSON.stringify(all('SELECT COUNT(*) n FROM inventory_items i WHERE i.is_liquor=1 AND i.counter_stock>0 AND NOT EXISTS(SELECT 1 FROM menu_items m WHERE m.inventory_item_id=i.id)')))

  console.log('== STOCK MOVEMENT / PEG DRAIN PATH ==')
  console.log('stock_movements table:', has('stock_movements'), 'rows:', n('stock_movements'))
  console.log('recent pours:', JSON.stringify(all("SELECT COUNT(*) n, MIN(created_at) first, MAX(created_at) last FROM stock_movements WHERE reference_type='order'")))

  console.log('== KITCHEN/RECIPE ==')
  console.log('recipe_ingredients:', has('recipe_ingredients') ? n('recipe_ingredients') : 'no table')
  console.log('kitchen items no recipe:', JSON.stringify(all("SELECT COUNT(*) n FROM menu_items m JOIN categories c ON c.id=m.category_id WHERE c.item_type='kitchen' AND m.is_available=1 AND m.inventory_item_id IS NULL")))

  console.log('== USERS / SHIFT ==')
  console.log('users:', JSON.stringify(all('SELECT id,name,role,is_active FROM users')))
  const sCols = all('PRAGMA table_info(shifts)').map(x => x.name)
  console.log('shift cols:', sCols.join(','))
  if (sCols.includes('status')) console.log('shifts:', JSON.stringify(all('SELECT status, COUNT(*) n FROM shifts GROUP BY status')))
  else if (sCols.includes('end_time')) console.log('shifts:', JSON.stringify(all('SELECT COUNT(*) n, SUM(CASE WHEN end_time IS NULL THEN 1 ELSE 0 END) open FROM shifts')))
  else console.log('shifts total:', JSON.stringify(all('SELECT COUNT(*) n FROM shifts')))

  console.log('== COMMERCIAL ==')
  console.log('expense cats:', has('expense_categories') ? n('expense_categories') : 'no table', '| expenses:', has('expenses') ? n('expenses') : 'no table')
  console.log('khata customers:', has('khata_customers') ? n('khata_customers') : 'no table')
  console.log('purchases:', has('purchases') ? n('purchases') : 'no table', '| items:', has('purchase_items') ? n('purchase_items') : 'no table')
  console.log('wholesale buyers:', has('wholesale_buyers') ? n('wholesale_buyers') : (has('buyers') ? n('buyers') : 'no table'))

  console.log('== EXCISE / REGISTER ==')
  console.log('mrp_history:', has('mrp_history') ? n('mrp_history') : 'no table')
  console.log('daily register tables:', ['daily_register','register_entries','excise_entries','daily_bar_register'].filter(has))
  console.log('tp/nTP cols on inv:', (() => { const c = all('PRAGMA table_info(inventory_items)').map(x => x.name); return JSON.stringify({ pool_priority: c.includes('pool_priority'), scm: c.includes('scm_item_code'), origin: c.includes('origin'), excise_class: c.includes('excise_class') }) })())

  console.log('== SETTINGS ==')
  console.log(JSON.stringify(all("SELECT key,value FROM settings WHERE key IN ('restaurant_name','restaurant_phone','printer_name','printer_width','upi_id','upi_payee_name','kot_enabled','bill_prefix','gst_number','hide_non_tp','setup_complete','activation_key','install_date')")))

  console.log('== SCHEMA / INTEGRITY ==')
  console.log('schema_version:', JSON.stringify(all('SELECT MAX(version) v FROM schema_version')))
  console.log('integrity:', JSON.stringify(all('PRAGMA integrity_check')))
  console.log('fk violations:', all('PRAGMA foreign_key_check').length)
  console.log('== APP STATE FILES ==')
  console.log('client.json:', fs.readFileSync(path.join(process.env.APPDATA, 'samindra', 'client.json'), 'utf8'))
  console.log('db exists:', fs.existsSync(DB), 'size:', fs.statSync(DB).size)
  db.close()
}).catch(e => console.log('ERR', e.message))
