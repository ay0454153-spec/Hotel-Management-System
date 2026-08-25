# HotelBarDost POS - User Guide

**Version:** 1.0.0  
**Company:** Mentark Tech Private Limited  
**Support:** 8421470722 (HotelBarDost) | 9 AM - 10 PM  
**License:** Custom license with annual maintenance ₹4,000 INR

---

## Table of Contents

1. [Introduction](#1-introduction)
2. [Getting Started](#2-getting-started)
3. [Dashboard](#3-dashboard)
4. [Table Management](#4-table-management)
5. [Order Management](#5-order-management)
6. [Kitchen Orders](#6-kitchen-orders)
7. [Bar Orders](#7-bar-orders)
8. [Khata (Credit Management)](#8-khata-credit-management)
9. [Menu Management](#9-menu-management)
10. [Bar Stock](#10-bar-stock)
11. [Kitchen Stock](#11-kitchen-stock)
12. [Purchases](#12-purchases)
13. [Reports](#13-reports)
14. [Users](#14-users)
15. [Settings](#15-settings)
16. [Backup](#16-backup)
17. [Excise Register](#17-excise-register)
18. [Troubleshooting](#18-troubleshooting)

---

## 1. Introduction

### What is HotelBarDost POS?

HotelBarDost POS is a comprehensive bar and restaurant management system designed for:
- Table-based order management
- Kitchen and bar order tracking
- Inventory management
- Billing and payment processing
- Credit (Khata) management
- Reporting and analytics
- Excise compliance

### Who Should Use This Guide?

This guide is for:
- **Cashiers** - Daily order and billing operations
- **Kitchen Staff** - Kitchen order management
- **Bar Staff** - Bar order management
- **Managers** - Inventory, reports, and user management
- **Owners** - Complete system overview and configuration

### User Roles

HotelBarDost POS has 5 user roles:

1. **Owner** - Full access to all features
2. **Manager** - Access to all features except user deletion
3. **Cashier** - Order management, billing, basic reports
4. **Kitchen** - Kitchen order management only
5. **Bar** - Bar order management only

### Navigation

**Sidebar Navigation:**
- Left sidebar shows all available screens
- Click on any item to navigate
- Active screen is highlighted

**Top Bar:**
- Shows current time
- Shows shift status (if enabled)
- Language selector
- User profile
- Logout button

---

## 2. Getting Started

### Login

**Email/Password Login:**
1. Enter your email address
2. Enter your password
3. Click "Login"

**PIN Login:**
1. Enter your 4-digit PIN
2. System automatically logs you in

**Forgot Password:**
- Contact support at 8421470722
- Owner can reset password in Users screen

### Session Management

**Session Timeout:**
- Default: 12 hours
- After timeout, you must login again
- Configurable in Settings

**Idle Detection:**
- Optional feature
- Locks screen after 5 minutes of inactivity
- PIN required to unlock

**Window Security:**
- PIN required after 5+ minutes of window minimize
- Configurable in Settings

### Setup Wizard

If this is your first time using HotelBarDost POS, the Setup Wizard will appear:

**Step 1: Welcome**
- Click "Get Started"

**Step 2: Restaurant Information**
- Restaurant name, address, phone, email, GSTIN

**Step 3: Owner Account**
- Owner name, email, password

**Step 4: PIN Setup**
- 4-digit PIN for quick login

**Step 5: Tax Settings**
- Food GST %, Liquor GST %, Currency symbol

**Step 6: Completion**
- Review and complete setup

---

## 3. Dashboard

### Overview

The Dashboard provides a real-time overview of your restaurant's performance.

### KPI Cards

**Today's Sales**
- Total revenue for today
- Updates in real-time

**Today's Orders**
- Number of orders today
- Updates in real-time

**Active Tables**
- Number of tables currently occupied
- Click to view Tables POS

**Low Stock**
- Number of items below minimum stock level
- Click to view Inventory

**Pending KOT**
- Kitchen orders waiting to be prepared
- Click to view Kitchen Orders

**Pending Bar**
- Bar orders waiting to be prepared
- Click to view Bar Orders

**Khata Pending**
- Total pending credit amount
- Click to view Khata

### Charts

**Weekly Revenue Chart**
- Sales trend for the last 7 days
- Hover over bars to see daily revenue

**Top Items Chart**
- Best-selling items
- Shows item name and quantity sold

### Recent Activity

Shows recent bills with:
- Bill number
- Table number
- Amount
- Time

---

## 4. Table Management

### Overview

Table Management allows you to configure your restaurant's tables.

### Access

Click "Table Management" in the sidebar (under Operations)

### Table Status Colors

- **Green** - Available
- **Orange** - Occupied
- **Red** - Billing
- **Gray** - Reserved

### Adding Tables

1. Click "Add Table" button
2. Enter table number (e.g., T-01)
3. Enter capacity (number of guests)
4. Select floor (e.g., Ground Floor)
5. Click "Save"

### Editing Tables

1. Click on a table
2. Modify table number, capacity, or floor
3. Click "Save"

### Deleting Tables

1. Click on a table
2. Click "Delete" button
3. Confirm deletion

### Floor Organization

Tables are organized by floor:
- Ground Floor
- First Floor
- Second Floor
- (Custom floors can be added)

### Opening Tables in POS

1. Go to Tables POS
2. Click on an available table
3. Table status changes to "Occupied"
4. Start adding items to order

---

## 5. Order Management

### Overview

Tables POS is the main screen for taking orders and billing.

### Access

Click "Tables POS" in the sidebar

### Screen Layout

**Left Panel - Table Grid**
- Shows all tables with status colors
- Click on table to select

**Middle Panel - Menu**
- Category sidebar (left)
- Items grid (right)
- Search bar (top)

**Right Panel - Cart**
- Selected items
- Quantity controls
- Special instructions
- Order/Bill buttons

### Creating an Order

**Step 1: Select Table**
1. Click on an available table (green)
2. Table turns orange (occupied)

**Step 2: Add Items**
1. Select category from left panel
2. Click on items to add to cart
3. Adjust quantities using + and - buttons
4. Add special instructions if needed

**Step 3: Send to Kitchen/Bar**
1. Click "Order" button
2. Order is sent to Kitchen Orders or Bar Orders
3. Table status remains "Occupied"

**Step 4: Modify Order**
1. Select the table again
2. Add more items or modify quantities
3. Click "Order" to update

### Hold and Restore Orders

**Hold Order:**
1. Click "Hold" button
2. Order is saved and table becomes available
3. Can restore later

**Restore Order:**
1. Click "Held Orders" button
2. Select order to restore
3. Order is loaded back into cart

### Discounts

**Apply Discount:**
1. Click "Discount" button
2. Select discount type:
   - Percentage (e.g., 10%)
   - Fixed amount (e.g., ₹100)
3. Enter discount value
4. Click "Apply"

### Barcode Scanning

**Note:** Barcode scanner support is implemented but requires hardware setup.

**To Use:**
1. Connect USB barcode scanner
2. Focus on search bar
3. Scan item barcode
4. Item is automatically added to cart

### Completing Order

**Step 1: Bill**
1. Click "Bill" button
2. Review order details
3. Select payment method:
   - Cash
   - UPI
   - Card
   - Khata (Credit)

**Step 2: Payment**
1. Enter payment amount
2. Click "Pay"
3. Receipt is generated
4. Table becomes available (green)

**Khata Payment:**
1. Select "Khata" as payment method
2. Enter customer name
3. Click "Pay"
4. Order is added to Khata
5. Collect payment later from Khata screen

---

## 6. Kitchen Orders

### Overview

Kitchen Orders screen allows kitchen staff to manage food orders.

### Access

Click "Kitchen Orders" in the sidebar

### Screen Layout

**KOT Cards**
- Each card shows one order
- Table number
- Order items
- Special instructions
- Status buttons

**Status Flow**
- New → Preparing → Ready → Delivered

### Managing Orders

**View New Orders:**
- Orders with "New" status appear at top
- Urgent orders highlighted (red border)

**Start Preparation:**
1. Click "Preparing" button
2. Status changes to "Preparing"
3. Order moves to Preparing section

**Mark Ready:**
1. Click "Ready" button
2. Status changes to "Ready"
3. Order moves to Ready section

**Mark Delivered:**
1. Click "Delivered" button
2. Status changes to "Delivered"
3. Order is removed from active list
4. Inventory is auto-deducted

### Urgency Indicators

Orders are highlighted based on time:
- **Red border** - More than 20 minutes old
- **Orange border** - More than 10 minutes old
- **No border** - Less than 10 minutes old

### History View

**View Past Orders:**
1. Click "History" toggle
2. Select date
3. View all orders for that date

### Auto-Refresh

Kitchen Orders auto-refreshes every 10 seconds to show new orders.

---

## 7. Bar Orders

### Overview

Bar Orders screen allows bar staff to manage drink orders.

### Access

Click "Bar Orders" in the sidebar

### Screen Layout

**Order Cards**
- Each card shows one order
- Table number
- Order items with peg sizes
- Status buttons

**Peg Size Badges**
- 90ml - Small peg
- 180ml - Medium peg
- 375ml - Large peg
- 750ml - Full bottle

### Status Flow

New → Preparing → Ready → Served

### Managing Orders

**View New Orders:**
- Orders with "New" status appear at top
- Urgent orders highlighted

**Start Preparation:**
1. Click "Preparing" button
2. Status changes to "Preparing"

**Mark Ready:**
1. Click "Ready" button
2. Status changes to "Ready"

**Mark Served:**
1. Click "Served" button
2. Status changes to "Served"
3. Order is removed from active list
4. Inventory is auto-deducted

### Peg Size Configuration

Peg sizes are configured in:
- Menu Items (for menu items)
- Bar Stock (for inventory items)

### History View

**View Past Orders:**
1. Click "History" toggle
2. Select date
3. View all orders for that date

### Auto-Refresh

Bar Orders auto-refreshes every 10 seconds.

---

## 8. Khata (Credit Management)

### Overview

Khata screen manages customer credit accounts.

### Access

Click "Khata" in the sidebar

### Screen Layout

**Summary Cards**
- Total pending amount
- Number of pending bills

**Customer List**
- Customer name
- Pending amount
- Number of bills
- Collection button

### Adding to Khata

**During Billing:**
1. Select "Khata" as payment method
2. Enter customer name
3. Click "Pay"
4. Order is added to Khata

### Collecting Payment

**Step 1: Select Customer**
1. Find customer in list
2. Click "Collect" button

**Step 2: Select Bills**
1. Select bills to collect
2. View total amount

**Step 3: Payment Method**
1. Select payment method:
   - Cash
   - UPI
   - Card

**Step 4: Complete**
1. Enter payment amount
2. Click "Collect"
3. Bills are marked as paid
4. Customer is removed from pending list

### Viewing Collection History

**Recent Collections:**
- Shows recently collected payments
- Customer name, amount, date, method

---

## 9. Menu Management

### Overview

Menu Items screen allows you to manage your restaurant's menu.

### Access

Click "Menu Items" in the sidebar

### Screen Layout

**Category Sidebar (Left)**
- All categories
- Click to filter items

**Items Table (Right)**
- Item name
- Category
- Price
- Availability toggle
- Actions (Edit, Delete)

### Adding Categories

1. Click "Add Category" button
2. Enter category name (e.g., Starters)
3. Select icon (emoji)
4. Set sort order
5. Click "Save"

### Adding Menu Items

**Step 1: Click "Add Item"**
2. Enter item name
3. Select category
4. Enter price
5. Enter description (optional)
6. Set availability (toggle)
7. Click "Save"

### Advanced Menu Features

**Link to Inventory (Liquor Items):**
1. Edit menu item
2. Select inventory item from dropdown
3. Select peg size (90ml, 180ml, 375ml, 750ml)
4. Price is auto-calculated based on inventory cost + commission

**Barcode:**
1. Edit menu item
2. Enter barcode number
3. Save
4. Can scan barcode to add item to order

**Auto-Price Calculation:**
- For liquor items linked to inventory
- Price = Cost + Commission
- Commission can be fixed amount or percentage

### Editing Menu Items

1. Click "Edit" on item
2. Modify details
3. Click "Save"

### Deleting Menu Items

1. Click "Delete" on item
2. Confirm deletion
3. Item is removed from menu

### Availability Toggle

- Click toggle to enable/disable item
- Disabled items don't appear in POS
- Useful for out-of-stock items

---

## 10. Bar Stock

### Overview

Bar Stock screen manages liquor inventory.

### Access

Click "Bar Stock" in the sidebar

### Screen Layout

**Filter Bar**
- All, Low Stock, Critical, Out of Stock
- Category filter

**Items Table**
- Brand name
- Category
- Current stock
- Unit
- Minimum stock level
- Health badge
- Actions

### Stock Health Badges

- **Green** - In Stock
- **Orange** - Low Stock
- **Red** - Critical
- **Red** - Out of Stock

### Adding Liquor Items

**Step 1: Click "Add Item"**
2. Enter brand name
3. Select category (Whisky, Rum, Vodka, etc.)
4. Enter current stock
5. Select unit (Bottles)
6. Enter minimum stock level
7. Enter cost per unit
8. Set bottle size (750ml, 375ml, etc.)
9. Configure commission:
   - Type: Fixed or Percentage
   - Value: Commission amount
10. Click "Save"

### Stock Adjustments

**Step 1: Click "Adjust" on item**
2. Select movement type:
   - In (Stock received)
   - Out (Stock consumed)
3. Enter quantity
4. Enter notes (optional)
5. Enter supplier (for In)
6. Enter invoice number (for In)
7. Click "Adjust"

### Issue to Bar

**Step 1: Click "Issue" on item**
2. Enter quantity to issue
3. Enter notes
4. Click "Issue"
5. Stock is moved from store to counter

### Commission-Based Pricing

For bar items, price is calculated as:
- **Fixed Commission:** Price = Cost + Fixed Amount
- **Percentage Commission:** Price = Cost + (Cost × Percentage%)

This allows flexible pricing based on cost.

### Auto-Refresh

Bar Stock auto-refreshes every 15 seconds.

---

## 11. Kitchen Stock

### Overview

Kitchen Stock screen manages food inventory.

### Access

Click "Kitchen Stock" in the sidebar

### Screen Layout

**Filter Bar**
- All, Low Stock, Critical, Out of Stock
- Category filter

**Items Table**
- Item name
- Category
- Current stock
- Unit
- Minimum stock level
- Health badge
- Actions

### Adding Food Items

**Step 1: Click "Add Item"**
2. Enter item name
3. Select category (Vegetables, Meat, Dairy, etc.)
4. Enter current stock
5. Select unit (Kg, Liters, Pieces)
6. Enter minimum stock level
7. Enter cost per unit
8. Click "Save"

### Stock Adjustments

**Step 1: Click "Adjust" on item**
2. Select movement type:
   - In (Stock received)
   - Out (Stock consumed)
3. Enter quantity
4. Enter notes
5. Click "Adjust"

### Stock Health

Same as Bar Stock:
- Green - In Stock
- Orange - Low Stock
- Red - Critical/Out of Stock

---

## 12. Purchases

### Overview

Purchases screen manages purchase orders from suppliers.

### Access

Click "Purchases" in the sidebar

### Screen Layout

**Purchase Orders List**
- Purchase order number
- Supplier name
- Date
- Status (Draft, Confirmed)
- Total amount
- Actions

### Adding Suppliers

1. Click "Add Supplier" button
2. Enter supplier name
3. Enter contact details
4. Click "Save"

### Creating Purchase Orders

**Step 1: Click "New Purchase"**
2. Select supplier
3. Add line items:
   - Select inventory item
   - Enter quantity
   - Enter rate
   - Enter tax
4. Click "Save as Draft"

### Confirming Purchase

1. Click on draft purchase
2. Review details
3. Click "Confirm"
4. Stock is automatically updated
5. Purchase status changes to "Confirmed"

### Purchase Status

- **Draft** - Not yet confirmed
- **Confirmed** - Stock updated

---

## 13. Reports

### Overview

Reports screen provides sales analytics and end-of-day summaries.

### Access

Click "Reports" in the sidebar

### Report Tabs

**Sales Tab**
- Daily revenue chart
- Sales by date
- Total revenue
- Bill count
- Average bill value

**Analytics Tab**
- Payment methods breakdown
- Revenue by category
- Top products
- Inventory value

**End of Day Tab**
- Daily summary
- vs Yesterday comparison
- Payment breakdown
- Top items
- Hourly breakdown
- Table performance
- Shift summary

### Date Range Selection

1. Click date picker
2. Select start date
3. Select end date
4. Reports update automatically

### Exporting Reports

**CSV Export:**
1. Click "Export CSV" button
2. Select save location
3. Report is saved as CSV file

**Print Report:**
1. Click "Print" button
2. Select printer
3. Report is printed

**Share as Text:**
1. Click "Share" button
2. Report is copied to clipboard
3. Paste into email or message

---

## 14. Users

### Overview

Users screen manages user accounts and permissions.

### Access

Click "Users" in the sidebar

**Note:** Only Owner and Manager roles can access this screen.

### User Roles

**Owner** - Full access to all features
**Manager** - Access to all features except user deletion
**Cashier** - Order management, billing, basic reports
**Kitchen** - Kitchen order management only
**Bar** - Bar order management only

### Adding Users

**Step 1: Click "Add User"**
2. Enter user name
3. Enter email
4. Enter password
5. Select role
6. Click "Save"

### Setting PIN

1. Click "Set PIN" on user
2. Enter 4-digit PIN
3. Click "Save"

### Resetting Password

1. Click "Reset Password" on user
2. Enter new password
3. Click "Save"

### Activating/Deactivating Users

1. Click toggle on user
2. Active users can login
3. Inactive users cannot login

### Deleting Users

**Note:** Only Owner can delete users.

1. Click "Delete" on user
2. Confirm deletion
3. User is removed

---

## 15. Settings

### Overview

Settings screen allows you to configure HotelBarDost POS.

### Access

Click "Settings" in the sidebar

### Settings Sections

**Restaurant Information**
- Restaurant name
- Address
- Phone
- Email
- GSTIN

**Bill Settings**
- Bill prefix
- Bill starting number
- Currency symbol

**GST Settings**
- Food GST percentage
- Liquor GST percentage

**Printer Settings**
- Printer selection (58mm/80mm)
- Paper size configuration
- Number of copies
- Auto-print option

**Opening Hours**
- Opening time
- Closing time

**Session/Security**
- Session timeout hours
- Require PIN on resume
- Lock screen after idle
- Owner auto-login

**Excise/License**
- Excise licence number
- Excise licence type
- Excise district
- Excise capacity

**Menu Categories**
- Add/edit/delete categories
- Set icons and sort order

**Database**
- Export database
- Import database

---

## 16. Backup

### Overview

Backup screen allows you to backup and restore your database.

### Access

Click "Backup" in the sidebar

### Current Database Info

- Database path
- Database size
- Last backup timestamp

### Creating Backup

**Manual Backup:**
1. Click "Create Backup" button
2. Select save location
3. Backup is saved as .db file

**Automatic Backup:**
- Currently not implemented
- Planned for future release

### Restoring Backup

**Warning:** This will replace your current database.

1. Click "Restore from Backup" button
2. Select backup file
3. Confirm restore
4. Application will reload

### Backup History

Shows:
- Backup date
- Backup size
- Backup location

---

## 17. Excise Register

### Overview

Excise Register screen provides excise compliance reporting.

### Access

Click "Excise Register" in the sidebar

**Note:** Only Owner and Manager roles can access this screen.

### Report Types

**Daily Register**
- Shows daily stock movements
- Brand-wise tracking
- Opening stock
- Purchases
- Sales
- Closing stock

**Monthly Statement**
- Shows monthly summary
- Aggregated data for reporting

### Viewing Daily Register

1. Select date
2. View brand-wise stock movements
3. Export as CSV if needed

### Exporting

**CSV Export:**
1. Click "Export CSV" button
2. Select save location
3. Report is saved as CSV file

**Print:**
1. Click "Print" button
2. Select printer
3. Report is printed

---

## 18. Troubleshooting

### Common Issues

**Login Issues**
- **Forgot Password:** Contact support at 8421470722
- **PIN Not Working:** Use email/password login, then reset PIN

**Database Issues**
- **Database Not Loading:** Restart application
- **Data Lost:** Restore from backup in Backup screen

**Performance Issues**
- **Application Slow:** Close other applications
- **Freezing:** Restart application

**Order Issues**
- **Order Not Sending:** Check internet connection (if applicable)
- **Payment Failed:** Try again or use different payment method

**Inventory Issues**
- **Stock Not Updating:** Refresh screen (F5)
- **Negative Stock:** Check stock adjustments

### Error Messages

**"Database not initialized"**
- Restart application
- Check database file exists

**"Session expired"**
- Login again
- Check session timeout settings

**"Permission denied"**
- Check your user role
- Contact manager or owner

### Getting Help

**Contact Support:**
- Phone: 8421470722 (HotelBarDost)
- Support Hours: 9 AM - 10 PM
- Company: Mentark Tech Private Limited

**In-App Help:**
- Click "Help" menu
- Select "User Guide"
- Select "Contact Support"

### Exporting Diagnostics

**For Support:**
1. Go to Diagnostics screen (Help > Diagnostics)
2. Click "Export Support Package"
3. Send to support

---

## Support Information

**Contact:** 8421470722 (HotelBarDost)  
**Support Hours:** 9 AM - 10 PM  
**Company:** Mentark Tech Private Limited  
**License:** Custom license with annual maintenance ₹4,000 INR

---

*This guide covers all features of HotelBarDost POS. For installation and setup, refer to the Installation Guide and Quick Start Guide.*
