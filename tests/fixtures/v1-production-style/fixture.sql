PRAGMA foreign_keys = OFF;
BEGIN TRANSACTION;

-- Schema is assumed to already be created by the application (migrations 1-16).
-- This file only inserts synthetic data.

-- Users (synthetic, no real data)
INSERT INTO users (id, name, email, password_hash, pin, role, is_active, created_at) VALUES
(1, 'Owner User', 'owner@hotel.local', '$2a$10$hashedhashedhashed', '111111', 'owner', 1, '2026-01-01 10:00:00'),
(2, 'Cashier User', 'cashier@hotel.local', '$2a$10$hashedhashedhashed', '222222', 'cashier', 1, '2026-01-01 10:00:00');

-- Categories
INSERT INTO categories (id, name, icon, sort_order, created_at) VALUES
(1, 'Liquor', '🥃', 1, '2026-01-01 10:00:00'),
(2, 'Food', '🍽️', 2, '2026-01-01 10:00:00');

-- Inventory items
-- V1 stock: current_stock is independently maintained, sometimes not equal to store+counter
INSERT INTO inventory_items (id, name, category, current_stock, store_stock, counter_stock, unit, min_stock_level, cost_per_unit, is_liquor, bottle_size_ml, commission_type, commission_value, barcode, created_at, updated_at) VALUES
(1, 'Royal Stag 750ml', 'Whisky', 9.84, 0.0, 9.84, 'bottles', 2.0, 400.0, 1, 750, 'percent', 150.0, '8901234567890', '2026-01-01 10:00:00', '2026-09-16 12:00:00'),
(2, 'Paneer 1kg', 'Dairy', 4.0, 4.0, 0.0, 'kg', 1.0, 300.0, 0, NULL, 'fixed', 0.0, 'PANNER001', '2026-01-01 10:00:00', '2026-09-16 12:00:00'),
(3, 'Soda 750ml', 'Beverage', 5.0, 5.0, 0.0, 'bottles', 2.0, 25.0, 0, NULL, 'fixed', 0.0, 'SODA750', '2026-01-01 10:00:00', '2026-09-16 12:00:00');

-- Menu items
INSERT INTO menu_items (id, category_id, name, description, price, is_available, inventory_item_id, peg_size_ml, barcode, created_at) VALUES
(1, 1, 'Royal Stag 60ml', 'Premium whisky peg', 150.0, 1, 1, 60, 'RS60', '2026-01-01 10:00:00'),
(2, 1, 'Royal Stag 90ml', 'Large whisky peg', 220.0, 1, 1, 90, 'RS90', '2026-01-01 10:00:00'),
(3, 2, 'Paneer Butter Masala', 'Cottage cheese curry', 300.0, 1, 2, NULL, 'PBM001', '2026-01-01 10:00:00'),
(4, 2, 'Soda Water', 'Plain soda', 50.0, 1, 3, NULL, 'SODA001', '2026-01-01 10:00:00');

-- Tables
INSERT INTO tables (id, table_number, capacity, status, floor_name, created_at) VALUES
(1, 'T1', 4, 'available', 'Ground Floor', '2026-01-01 10:00:00');

-- Orders
-- id=1 : open (not yet billed)
-- id=2 : billed (payment pending)
-- id=3 : paid
-- id=4 : cancelled
INSERT INTO orders (id, table_id, user_id, status, notes, created_at, updated_at) VALUES
(1, 1, 2, 'open', '', '2026-09-15 19:00:00', '2026-09-15 19:05:00'),
(2, 1, 2, 'billed', '', '2026-09-15 19:30:00', '2026-09-15 19:35:00'),
(3, 1, 2, 'paid', '', '2026-09-15 20:00:00', '2026-09-15 20:10:00'),
(4, 1, 2, 'cancelled', '', '2026-09-15 20:30:00', '2026-09-15 20:35:00');

-- Order items
INSERT INTO order_items (id, order_id, menu_item_id, item_name, quantity, unit_price, notes) VALUES
(1, 1, 1, 'Royal Stag 60ml', 2, 150.0, ''),
(2, 2, 1, 'Royal Stag 60ml', 2, 150.0, ''),
(3, 3, 1, 'Royal Stag 90ml', 1, 220.0, ''),
(4, 3, 3, 'Paneer Butter Masala', 1, 300.0, ''),
(5, 4, 4, 'Soda Water', 1, 50.0, '');

-- Bills
-- B-0001 : billed, unpaid (correct V1 ambiguity: paid_at NULL)
-- B-0002 : paid (order paid, paid_at set)
-- B-0003 : V1 bug — paid_at set but order.status is cancelled
INSERT INTO bills (id, order_id, bill_number, subtotal, food_subtotal, liquor_subtotal, gst_percent, gst_amount, food_gst_percent, food_gst_amount, liquor_excise_percent, liquor_excise_amount, discount_type, discount_value, discount_amount, grand_total, payment_method, paid_at, created_by, khata_customer_name, khata_status, collected_at, collected_by, collection_method) VALUES
(1, 2, 'B-0001', 300.0, 0.0, 300.0, 5.0, 15.0, 5.0, 0.0, 0.0, 0.0, 'none', 0.0, 0.0, 315.0, 'cash', NULL, 2, NULL, NULL, NULL, NULL, NULL),
(2, 3, 'B-0002', 520.0, 300.0, 220.0, 5.0, 26.0, 5.0, 15.0, 0.0, 0.0, 'none', 0.0, 0.0, 546.0, 'upi', '2026-09-15 20:05:00', 2, NULL, NULL, NULL, NULL, NULL),
(3, 4, 'B-0003', 50.0, 0.0, 0.0, 5.0, 2.5, 5.0, 0.0, 0.0, 0.0, 'none', 0.0, 0.0, 52.5, 'cash', '2026-09-15 20:32:00', 2, NULL, NULL, NULL, NULL, NULL);

-- Purchases
-- id=1 : confirmed purchase of Royal Stag and Paneer
INSERT INTO purchases (id, supplier_id, invoice_number, tp_number, tp_date, invoice_date, due_date, subtotal, tax_amount, total_amount, status, notes, created_at, created_by) VALUES
(1, 1, 'INV-001', 'TP-2026-001', '2026-09-14', '2026-09-14', '2026-09-30', 4500.0, 0.0, 4500.0, 'confirmed', '', '2026-09-14 11:00:00', 1);

INSERT INTO purchase_items (id, purchase_id, inventory_item_id, item_name, quantity, unit, rate, tax_percent, total_amount) VALUES
(1, 1, 1, 'Royal Stag 750ml', 10.0, 'bottles', 400.0, 0.0, 4000.0),
(2, 1, 2, 'Paneer 1kg', 5.0, 'kg', 100.0, 0.0, 500.0);

-- Suppliers
INSERT INTO suppliers (id, name, phone, email, address, gstin, created_at) VALUES
(1, 'Synthetic Supplier', '0000000000', 'supplier@example.local', 'Jalna', 'GSTIN12345', '2026-01-01 10:00:00');

-- Stock movements
-- Purchases
INSERT INTO stock_movements (id, inventory_item_id, movement_type, quantity, reference_type, reference_id, notes, created_at, created_by) VALUES
(1, 1, 'in', 10.0, 'purchase', 1, 'Purchase TP-2026-001', '2026-09-14 11:05:00', 1),
(2, 2, 'in', 5.0, 'purchase', 1, 'Purchase TP-2026-001', '2026-09-14 11:05:00', 1);

-- Billing OUT (V1: generated at bill time)
-- 2x60ml = 0.160 bottles; 1x90ml = 0.120 bottles
INSERT INTO stock_movements (id, inventory_item_id, movement_type, quantity, reference_type, reference_id, notes, created_at, created_by) VALUES
(3, 1, 'out', 0.16, 'bill', 1, 'Bill B-0001', '2026-09-15 19:35:00', 2),
(4, 1, 'out', 0.12, 'bill', 2, 'Bill B-0002', '2026-09-15 20:05:00', 2),
(5, 2, 'out', 1.0, 'bill', 2, 'Bill B-0002', '2026-09-15 20:05:00', 2),
(6, 3, 'out', 1.0, 'bill', 3, 'Bill B-0003 (cancelled order)', '2026-09-15 20:32:00', 2);

-- Schema version as observed in V1
INSERT INTO schema_version (version, applied_at, description) VALUES
(16, '2026-09-01 10:00:00', 'Initial V1 migration state');

-- Settings
INSERT INTO settings (key, value, updated_at) VALUES
('bill_prefix', 'B-', '2026-01-01 10:00:00'),
('bill_starting_number', '1', '2026-01-01 10:00:00'),
('restaurant_name', 'HotelBarDost Test', '2026-01-01 10:00:00'),
('gst_percent', '5', '2026-01-01 10:00:00');

COMMIT;
