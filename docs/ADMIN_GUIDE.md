# HotelBarDost POS - Administrator Guide

**Version:** 1.0.0  
**Company:** Mentark Tech Private Limited  
**Support:** 8421470722 (HotelBarDost) | 9 AM - 10 PM  
**License:** Custom license with annual maintenance ₹4,000 INR

---

## Table of Contents

1. [Introduction](#1-introduction)
2. [Setup Wizard Deep Dive](#2-setup-wizard-deep-dive)
3. [User Management](#3-user-management)
4. [Role-Based Access Control](#4-role-based-access-control)
5. [Menu Configuration](#5-menu-configuration)
6. [Inventory Setup](#6-inventory-setup)
7. [Table Configuration](#7-table-configuration)
8. [GST and Tax Settings](#8-gst-and-tax-settings)
9. [Printer Configuration](#9-printer-configuration)
10. [Backup and Restore](#10-backup-and-restore)
11. [Excise Compliance](#11-excise-compliance)
12. [Database Management](#12-database-management)
13. [System Security](#13-system-security)
14. [License Management](#14-license-management)
15. [Support and Maintenance](#15-support-and-maintenance)

---

## 1. Introduction

### Who Should Use This Guide?

This guide is for:
- **Owners** - Complete system administration
- **Managers** - Day-to-day system management

### Administrator Responsibilities

- Configure restaurant settings
- Manage user accounts and permissions
- Set up menu and inventory
- Configure tax and GST settings
- Manage backups
- Ensure excise compliance
- Handle license and support

### Access Requirements

- Owner role has full access to all administrative features
- Manager role has access to most features except user deletion

---

## 2. Setup Wizard Deep Dive

### When Does Setup Wizard Run?

Setup Wizard runs automatically when:
- Application is launched for the first time
- No users exist in the database
- `setup_complete` setting is false

### Setup Wizard Steps

#### Step 1: Welcome
- Introduction to HotelBarDost POS
- Overview of features
- Click "Get Started"

#### Step 2: Restaurant Information

**Fields:**
- **Restaurant Name** - Displayed on receipts and dashboard
- **Address** - Full restaurant address
- **Phone** - Restaurant contact number
- **Email** - Restaurant email address
- **GSTIN** - GST identification number (required for tax compliance)

**Best Practices:**
- Use official restaurant name
- Include complete address for receipts
- Use business phone number
- GSTIN must match your GST registration

#### Step 3: Owner Account

**Fields:**
- **Owner Name** - Your full name
- **Email** - Your email address
- **Password** - Strong password (minimum 6 characters)
- **Confirm Password** - Re-enter password

**Best Practices:**
- Use strong password (mix of letters, numbers, symbols)
- Use email you check regularly
- Remember password - no recovery mechanism yet

#### Step 4: PIN Setup

**Fields:**
- **PIN** - 4-digit PIN for quick login
- **Confirm PIN** - Re-enter PIN

**Best Practices:**
- Use PIN you can remember
- Don't use obvious PINs (1234, 0000)
- PIN can be changed later in Users screen

#### Step 5: Tax Settings

**Fields:**
- **Food GST %** - GST rate for food items (default: 5%)
- **Liquor GST %** - GST rate for liquor items (default: 28%)
- **Currency Symbol** - Currency symbol (default: ₹)

**Best Practices:**
- Verify GST rates with your accountant
- Food GST typically 5% in India
- Liquor GST typically 28% in India
- Currency symbol should match your location

#### Step 6: Completion

**What Happens:**
- Settings are saved to database
- Default tables are created (10 tables)
- Default categories are created (Starters, Main Course)
- Default menu items are created (19 items)
- Owner account is created
- Application loads dashboard

### Re-running Setup Wizard

**To Reset Setup:**
1. Open database: `C:\Users\[YourName]\AppData\Local\samindra\samindra.db`
2. Set `setup_complete` setting to 'false'
3. Restart application
4. Setup Wizard will appear again

**Warning:** This will reset all settings but preserve data.

---

## 3. User Management

### Access

Click "Users" in the sidebar

**Note:** Only Owner and Manager roles can access this screen.

### User Roles

**Owner**
- Full access to all features
- Can create, edit, delete users
- Can change system settings
- Can access excise register

**Manager**
- Access to all features except user deletion
- Can create, edit users
- Can change system settings
- Can access excise register

**Cashier**
- Order management
- Billing
- Basic reports
- Cannot access settings or users

**Kitchen**
- Kitchen order management only
- Cannot access other screens

**Bar**
- Bar order management only
- Cannot access other screens

### Creating Users

**Step 1: Click "Add User"**
2. Enter user name
3. Enter email address
4. Enter password (minimum 6 characters)
5. Select role from dropdown
6. Click "Save"

**Best Practices:**
- Use real names for accountability
- Use work email addresses
- Assign appropriate role based on responsibilities
- Use strong passwords

### Setting PIN

**Why PIN?**
- Quick login without typing password
- More convenient for frequent logins
- Can be required after window minimize

**To Set PIN:**
1. Click "Set PIN" on user
2. Enter 4-digit PIN
3. Click "Save"

**Best Practices:**
- Use unique PIN for each user
- Don't share PINs
- Change PINs periodically

### Resetting Password

**When to Reset:**
- User forgot password
- Security concern
- User left organization

**To Reset:**
1. Click "Reset Password" on user
2. Enter new password
3. Click "Save"

**Note:** Currently no email-based password recovery. Contact support if needed.

### Activating/Deactivating Users

**When to Deactivate:**
- Employee left organization
- Temporary suspension
- Security concern

**To Deactivate:**
1. Click toggle on user
2. User cannot login
3. Data is preserved

**To Reactivate:**
1. Click toggle again
2. User can login again

### Deleting Users

**Warning:** Only Owner can delete users. This action cannot be undone.

**When to Delete:**
- User left permanently
- Test account no longer needed

**To Delete:**
1. Click "Delete" on user
2. Confirm deletion
3. User is removed from database

**Note:** Orders and bills created by user are preserved.

### User Permissions Matrix

| Feature | Owner | Manager | Cashier | Kitchen | Bar |
|---------|-------|---------|---------|---------|-----|
| Dashboard | ✅ | ✅ | ✅ | ❌ | ❌ |
| Tables POS | ✅ | ✅ | ✅ | ❌ | ❌ |
| Kitchen Orders | ✅ | ✅ | ✅ | ✅ | ❌ |
| Bar Orders | ✅ | ✅ | ✅ | ❌ | ✅ |
| Khata | ✅ | ✅ | ✅ | ❌ | ❌ |
| Bar Stock | ✅ | ✅ | ❌ | ❌ | ❌ |
| Kitchen Stock | ✅ | ✅ | ❌ | ❌ | ❌ |
| Purchases | ✅ | ✅ | ❌ | ❌ | ❌ |
| Reports | ✅ | ✅ | ✅ | ❌ | ❌ |
| Menu Items | ✅ | ✅ | ❌ | ❌ | ❌ |
| Users | ✅ | ✅ | ❌ | ❌ | ❌ |
| Settings | ✅ | ✅ | ❌ | ❌ | ❌ |
| Backup | ✅ | ✅ | ❌ | ❌ | ❌ |
| Excise Register | ✅ | ✅ | ❌ | ❌ | ❌ |

---

## 4. Role-Based Access Control

### How RBAC Works

HotelBarDost POS uses role-based access control (RBAC):
- Each user is assigned a role
- Each role has specific permissions
- Permissions are enforced at screen level

### Implementing Custom Roles

**Current State:**
- 5 fixed roles (Owner, Manager, Cashier, Kitchen, Bar)
- Cannot create custom roles

**Future Enhancement:**
- Custom role creation planned
- Granular permissions planned

### Best Practices

**Assign Roles Based on Job Function:**
- Owner → Owner role
- Restaurant Manager → Manager role
- Cashier → Cashier role
- Chef → Kitchen role
- Bartender → Bar role

**Principle of Least Privilege:**
- Give users only the access they need
- Don't give Manager role to Cashier
- Review permissions regularly

---

## 5. Menu Configuration

### Access

Click "Menu Items" in the sidebar

**Note:** Only Owner and Manager roles can access this screen.

### Category Management

**Adding Categories:**
1. Click "Add Category" button
2. Enter category name
3. Select icon (emoji)
4. Set sort order (lower numbers appear first)
5. Click "Save"

**Best Practices:**
- Use clear category names
- Use relevant icons
- Sort categories logically (Starters → Main Course → Desserts)
- Keep categories to 10-15 for better UX

**Editing Categories:**
1. Click "Edit" on category
2. Modify name, icon, or sort order
3. Click "Save"

**Deleting Categories:**
1. Click "Delete" on category
2. Confirm deletion
3. Items in category are not deleted
4. Items are moved to "Uncategorized"

### Menu Item Management

**Adding Menu Items:**

**Basic Information:**
- Item name
- Category
- Price
- Description (optional)
- Availability toggle

**Advanced Features:**

**Link to Inventory (Liquor Items):**
- Select inventory item from dropdown
- Select peg size (90ml, 180ml, 375ml, 750ml)
- Price is auto-calculated based on inventory cost + commission
- Enables automatic stock deduction

**Barcode:**
- Enter barcode number
- Enables barcode scanning in POS
- Useful for quick item lookup

**Auto-Price Calculation:**
- For liquor items linked to inventory
- Price = Cost + Commission
- Commission can be fixed amount or percentage
- Ensures consistent pricing

**Best Practices:**
- Use clear, descriptive item names
- Set competitive prices
- Link liquor items to inventory for auto-deduction
- Use barcodes for high-volume items
- Disable items when out of stock

### Menu Organization

**Sorting Items:**
- Items are sorted alphabetically by default
- Use category sort order to control category display

**Availability Management:**
- Disable items when out of stock
- Enable items when back in stock
- Customers cannot order disabled items

### Bulk Operations

**Currently Not Supported:**
- Bulk import from CSV/Excel
- Bulk price update
- Bulk availability toggle

**Future Enhancement:**
- Menu import/export planned
- Bulk operations planned

---

## 6. Inventory Setup

### Access

Click "Bar Stock" or "Kitchen Stock" in the sidebar

**Note:** Only Owner and Manager roles can access this screen.

### Inventory Types

**Bar Stock (Liquor)**
- Alcoholic beverages
- Measured in bottles
- Supports peg sizes
- Commission-based pricing

**Kitchen Stock (Food)**
- Food items
- Measured in Kg, Liters, Pieces
- No peg sizes
- Standard pricing

### Setting Up Bar Stock

**Adding Liquor Items:**

**Basic Information:**
- Brand name
- Category (Whisky, Rum, Vodka, etc.)
- Current stock
- Unit (Bottles)
- Minimum stock level
- Cost per unit

**Advanced Configuration:**

**Bottle Size:**
- 750ml (Full bottle)
- 375ml (Half bottle)
- 180ml (Quarter bottle)
- 90ml (Small bottle)

**Commission Configuration:**
- Type: Fixed or Percentage
- Value: Commission amount
- Used for auto-price calculation

**Best Practices:**
- Use official brand names
- Set appropriate minimum stock levels
- Configure commission for profit margin
- Link to menu items for auto-deduction

### Setting Up Kitchen Stock

**Adding Food Items:**

**Basic Information:**
- Item name
- Category (Vegetables, Meat, Dairy, etc.)
- Current stock
- Unit (Kg, Liters, Pieces)
- Minimum stock level
- Cost per unit

**Best Practices:**
- Use clear item names
- Set appropriate minimum stock levels
- Track stock regularly
- Update costs when prices change

### Stock Management

**Stock Adjustments:**

**Stock In (Receiving):**
- Select "In" movement type
- Enter quantity received
- Enter supplier name
- Enter invoice number
- Enter notes
- Click "Adjust"

**Stock Out (Consumption):**
- Select "Out" movement type
- Enter quantity consumed
- Enter notes
- Click "Adjust"

**Issue to Bar:**
- Move stock from store to counter
- Enter quantity to issue
- Enter notes
- Click "Issue"

**Best Practices:**
- Record all stock movements
- Keep supplier invoices for reference
- Perform regular stock counts
- Investigate stock discrepancies

### Stock Health Monitoring

**Health Badges:**
- Green - In Stock (above minimum)
- Orange - Low Stock (below minimum)
- Red - Critical (very low)
- Red - Out of Stock (zero)

**Low Stock Alerts:**
- Dashboard shows low stock count
- Filter by "Low Stock" to see all low items
- Reorder when stock reaches minimum level

### Multi-Location Stock

**Current State:**
- Two stock locations: store_stock, counter_stock
- Store stock: Main storage
- Counter stock: Working stock at counter

**Future Enhancement:**
- Multiple locations planned
- Location transfer planned

---

## 7. Table Configuration

### Access

Click "Table Management" in the sidebar

**Note:** Only Owner and Manager roles can access this screen.

### Adding Tables

**Step 1: Click "Add Table"**
2. Enter table number (e.g., T-01)
3. Enter capacity (number of guests)
4. Select floor (e.g., Ground Floor)
5. Click "Save"

**Best Practices:**
- Use consistent numbering (T-01, T-02, etc.)
- Set accurate capacity
- Organize by floor
- Consider table layout

### Table Status

**Status Colors:**
- Green - Available
- Orange - Occupied
- Red - Billing
- Gray - Reserved

**Status Changes:**
- Available → Occupied: When order is created
- Occupied → Billing: When bill is generated
- Billing → Available: When payment is complete

### Floor Organization

**Default Floors:**
- Ground Floor
- First Floor
- Second Floor

**Custom Floors:**
- Can add custom floor names
- Tables are grouped by floor

**Best Practices:**
- Use logical floor names
- Group tables by physical location
- Consider capacity distribution

### Table Capacity

**Setting Capacity:**
- Enter number of guests table can accommodate
- Used for reservation planning
- Used for capacity planning

**Best Practices:**
- Set realistic capacity
- Consider table size
- Consider comfort level

### Visual Table Layout

**Current State:**
- Tables displayed in grid
- No visual floor plan

**Future Enhancement:**
- Drag-and-drop table arrangement planned
- Visual floor plan planned

---

## 8. GST and Tax Settings

### Access

Click "Settings" in the sidebar → GST Settings section

**Note:** Only Owner and Manager roles can access this screen.

### GST Configuration

**Food GST %**
- Default: 5%
- Applies to food items
- Configurable in Settings

**Liquor GST %**
- Default: 28%
- Applies to liquor items
- Configurable in Settings

**Best Practices:**
- Verify GST rates with accountant
- Follow government regulations
- Update rates when government changes
- Keep records of rate changes

### Tax Calculation

**Food Items:**
- Subtotal × Food GST % = Food GST Amount
- Example: ₹100 × 5% = ₹5

**Liquor Items:**
- Subtotal × Liquor GST % = Liquor GST Amount
- Example: ₹100 × 28% = ₹28

**Receipt Display:**
- Food GST shown separately
- Liquor GST shown separately
- Total GST shown

### Excise Tax

**Current State:**
- Excise tax is treated as GST for liquor
- Configured as "Liquor GST %"

**Future Enhancement:**
- Separate excise tax field planned
- Excise register integration planned

### Compliance

**GST Compliance:**
- Ensure correct GST rates
- Keep GSTIN updated
- Generate GST-compliant receipts
- Maintain records for audit

**Excise Compliance:**
- Use Excise Register for reporting
- Track liquor movements
- Maintain licence information

---

## 9. Printer Configuration

### Access

Click "Settings" in the sidebar → Printer Settings section

**Note:** Only Owner and Manager roles can access this screen.

### Printer Selection

**Available Printers:**
- HotelBarDost POS automatically detects Windows printers
- Select from dropdown list
- Shows default printer indicator
- Shows printer status

**Supported Printers:**
- 58mm thermal printers
- 80mm thermal printers
- Any Windows-compatible printer

### Paper Size Configuration

**58mm (Small Receipts):**
- Best for small receipts
- Suitable for takeout orders
- Saves paper

**80mm (Standard Receipts):**
- Standard receipt size
- More space for details
- Better for dine-in orders

### Print Settings

**Number of Copies:**
- Default: 1 copy
- Can configure multiple copies
- Useful for customer + kitchen copies

**Auto-Print Option:**
- Automatically print after payment
- Configurable in Settings
- Disabled by default

**Print on Payment:**
- Receipt prints when payment is completed
- Uses configured printer
- Silent printing (no dialog)

### Test Print

**To Test Printer:**
1. Configure printer in Settings
2. Create a test order
3. Complete payment
4. Verify receipt prints correctly
5. Check alignment and quality

### Printer Requirements

**Hardware:**
- USB thermal printer (58mm or 80mm)
- Windows printer driver installed
- Printer configured in Windows

**Software:**
- Windows printer driver installed
- Printer appears in Windows printer list
- Printer is online and ready

**Recommended Printers:**
- POS-5890 (58mm)
- POS-80 (80mm)
- Or equivalent thermal printers

### Implementation Details

**How Printing Works:**
- Uses Electron's `webContents.print()` API
- Leverages Windows printer drivers
- No ESC/POS commands needed
- Silent printing supported
- 15-second print timeout

**IPC Handler:**
- `billing:printBill` handler in `electron/ipc/billing.js` (lines 253-352)
- Creates hidden BrowserWindow to render receipt
- Loads receipt HTML via `buildReceiptHTML()` function
- Calls `webContents.print()` with configured options
- Returns success/error status

**Available via IPC:**
- `billing:getPrinters` - Enumerates Windows printers (lines 354-367)
- Uses `win.webContents.getPrintersAsync()` to list available printers
- Returns printer name, default status, and status

**Advantages:**
- Works with any Windows printer
- No direct USB communication needed
- Reliable print quality
- Standard Windows print pipeline

### Troubleshooting

**Printer Not Detected:**
- Check USB connection
- Verify printer installed in Windows
- Check printer is online
- Restart HotelBarDost POS
- Refresh printer list in Settings

**Print Quality Poor:**
- Check paper alignment
- Clean print head
- Replace paper roll
- Adjust print settings in Windows
- Check print density settings

**Receipt Not Printing:**
- Verify printer is selected in Settings
- Check printer is online
- Check paper is loaded
- Check Windows print queue
- Restart HotelBarDost POS

**Print Timeout:**
- Check printer connection
- Verify printer is not busy
- Check Windows print queue
- Increase timeout if needed (contact support)

---

## 10. Backup and Restore

### Access

Click "Backup" in the sidebar

**Note:** Only Owner and Manager roles can access this screen.

### Database Location

**Path:**
```
C:\Users\[YourName]\AppData\Local\samindra\samindra.db
```

**Size:**
- Varies based on data
- Typically 5-50MB

### Creating Backup

**Manual Backup:**
1. Click "Create Backup" button
2. Select save location
3. Enter backup name (optional)
4. Click "Save"
5. Backup is saved as .db file

**Best Practices:**
- Backup daily
- Backup before major changes
- Store backups in multiple locations
- Use descriptive backup names (e.g., samindra-backup-2024-01-15.db)

**Automatic Backup:**
- Currently not implemented
- Planned for future release

### Restoring Backup

**Warning:** This will replace your current database. All changes since the backup will be lost.

**Step 1: Click "Restore from Backup"**
2. Select backup file
3. Confirm restore
4. Application will reload
5. Database is restored

**Best Practices:**
- Test restore on test system first
- Verify backup integrity before restore
- Restore during off-peak hours
- Inform users before restore

### Backup History

**Information Shown:**
- Backup date
- Backup size
- Backup location

**Current State:**
- Manual backups only
- No automatic history tracking

**Future Enhancement:**
- Automatic backup history planned
- Scheduled backups planned

### Backup Best Practices

**Backup Schedule:**
- Daily backup recommended
- Before software updates
- Before major data changes
- After closing shifts

**Backup Storage:**
- Local storage (external drive)
- Cloud storage (optional)
- Multiple copies recommended

**Backup Verification:**
- Test restore periodically
- Verify backup file integrity
- Check backup file size

---

## 11. Excise Compliance

### Access

Click "Excise Register" in the sidebar

**Note:** Only Owner and Manager roles can access this screen.

### Excise Register Overview

Excise Register provides liquor movement tracking for regulatory compliance.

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
- Ready for submission

### Viewing Daily Register

**Step 1: Select Date**
2. View brand-wise movements
3. Check opening/closing stock
4. Verify purchases and sales

**Data Shown:**
- Brand name
- Bottle size
- Opening stock
- Purchases
- Sales
- Closing stock

### Exporting Reports

**CSV Export:**
1. Click "Export CSV" button
2. Select save location
3. Report is saved as CSV file
4. Can be opened in Excel

**Print:**
1. Click "Print" button
2. Select printer
3. Report is printed

### Excise Licence Information

**Configure in Settings:**
- Excise licence number
- Excise licence type (FL-III, etc.)
- Excise district
- Excise capacity

**Best Practices:**
- Keep licence information updated
- Verify with excise department
- Update when licence is renewed

### Compliance Requirements

**Daily:**
- Track all liquor movements
- Maintain accurate records
- Reconcile stock daily

**Monthly:**
- Generate monthly statement
- Submit to excise department
- Keep records for audit

**Annual:**
- Renew excise licence
- Update licence information
- Maintain annual records

### Best Practices

**Record Keeping:**
- Keep all purchase invoices
- Keep all sales records
- Maintain backup copies
- Keep records for required period

**Accuracy:**
- Reconcile stock regularly
- Verify data before submission
- Investigate discrepancies
- Correct errors promptly

---

## 12. Database Management

### Database Overview

**Database Type:** SQLite  
**Location:** Local file  
**Size:** Varies (5-50MB typical)

### Database Schema

**Main Tables:**
- users - User accounts
- tables - Restaurant tables
- categories - Menu categories
- menu_items - Menu items
- inventory_items - Inventory items
- orders - Customer orders
- order_items - Order line items
- bills - Bills/payments
- shifts - Shift records
- settings - Application settings
- purchases - Purchase orders
- kot_items - Kitchen order items
- bar_items - Bar order items

### Database Migrations

**Automatic Migrations:**
- Migrations run on application startup
- New columns are added automatically
- Data is preserved during migrations

**Migration History:**
- PIN column added to users
- inventory_item_id added to menu_items
- peg_size_ml added to menu_items
- Food/liquor split columns added to bills
- Commission fields added to inventory_items
- Shift reconciliation columns added
- Barcode columns added
- Khata columns added to bills
- store_stock and counter_stock added to inventory_items

### Database Maintenance

**Performance:**
- SQLite is lightweight
- No maintenance required for typical usage
- Automatic optimization on startup

**Size Management:**
- Database grows with data
- Consider archiving old data
- Backup before cleanup

**Integrity:**
- SQLite is robust
- Automatic transaction management
- Data corruption is rare

### Advanced Operations

**Direct Database Access:**
- Use SQLite browser tool
- Path: `C:\Users\[YourName]\AppData\Local\samindra\samindra.db`
- Use with caution

**Custom Queries:**
- Can run custom SQL queries
- For advanced reporting
- For data analysis

**Warning:**
- Direct database access is risky
- Backup before making changes
- Test on copy first

---

## 13. System Security

### Authentication

**Password Security:**
- Minimum 6 characters
- No complexity requirements
- Stored as bcrypt hash

**PIN Security:**
- 4-digit PIN
- Stored in database
- Can be required after window minimize

**Session Management:**
- 12-hour session timeout (configurable)
- Session stored in localStorage
- Auto-refresh on navigation

### Access Control

**Role-Based Access:**
- 5 user roles
- Screen-level permissions
- Cannot access unauthorized screens

**Owner Auto-Login:**
- Owner can bypass PIN
- Configurable in Settings
- Security trade-off for convenience

### Data Security

**Local Storage:**
- Database stored locally
- No cloud transmission
- No external dependencies

**Encryption:**
- Passwords hashed with bcrypt
- PIN stored in plain text (consider security implications)
- No data encryption at rest

**Backup Security:**
- Backups are unencrypted
- Store securely
- Consider encryption for sensitive data

### Network Security

**Current State:**
- No network features
- No external connections
- Air-gapped system

**Future Enhancement:**
- Cloud backup planned
- Multi-terminal planned
- Will require network security measures

### Best Practices

**Password Management:**
- Use strong passwords
- Change passwords regularly
- Don't share passwords
- Use unique passwords

**PIN Management:**
- Use unique PINs
- Don't share PINs
- Change PINs periodically
- Disable PIN if not needed

**Session Management:**
- Set appropriate session timeout
- Enable idle detection
- Require PIN on resume
- Logout when not in use

**Backup Security:**
- Store backups securely
- Encrypt sensitive backups
- Limit backup access
- Test restore regularly

---

## 14. License Management

### License Information

**License Type:** Custom license  
**License Cost:** Contact support for details  
**Annual Maintenance:** ₹4,000 INR  
**Company:** Mentark Tech Private Limited

### License Activation

**Current Process:**
1. Contact support at 8421470722
2. Provide restaurant details
3. Receive license key
4. Manual activation by support

**Future Enhancement:**
- In-app license activation planned
- License expiry tracking planned
- Auto-renewal planned

### License Terms

**One-Time Purchase:**
- Perpetual license
- No recurring fees
- Annual maintenance optional

**Annual Maintenance:**
- Fixed fee (contact support for details)
- Includes updates and support
- Optional but recommended

### License Compliance

**Single Terminal:**
- License is per terminal
- One installation per license
- Additional licenses for additional terminals

**Multi-Terminal:**
- Currently not supported
- Planned for future release
- Will require additional licenses

### License Verification

**Current State:**
- No in-app license verification
- Manual verification by support

**Future Enhancement:**
- Online license verification planned
- License expiry alerts planned

### Best Practices

**License Management:**
- Keep license information safe
- Renew maintenance annually
- Contact support for issues
- Report license changes

**Compliance:**
- One license per terminal
- Don't share license keys
- Report additional terminals
- Renew maintenance on time

---

## 15. Support and Maintenance

### Support Contact

**Primary Contact:**
- Phone: 8421470722 (HotelBarDost)
- Support Hours: 9 AM - 10 PM
- Company: Mentark Tech Private Limited

**When to Contact Support:**
- Installation issues
- License issues
- Critical bugs
- Data recovery
- Feature requests

### Support Process

**Before Contacting:**
1. Check this guide
2. Check User Guide
3. Check Troubleshooting section
4. Restart application
5. Check for updates

**When Contacting:**
1. Describe the issue clearly
2. Provide error messages
3. Provide screenshots if possible
4. Provide system information
5. Be available for troubleshooting

### Maintenance Schedule

**Daily:**
- Backup database
- Check low stock alerts
- Review daily reports

**Weekly:**
- Review weekly reports
- Reconcile inventory
- Check system performance

**Monthly:**
- Generate excise reports
- Review monthly reports
- Check disk space
- Test backup restore

**Quarterly:**
- Review user accounts
- Update settings as needed
- Check for updates
- Renew maintenance

### System Updates

**Update Process:**
1. Contact support for updates
2. Download update installer
3. Backup database
4. Run update installer
5. Test functionality

**Update Types:**
- Bug fixes
- New features
- Security patches
- Performance improvements

### Best Practices

**Proactive Maintenance:**
- Regular backups
- Monitor system health
- Update software regularly
- Train staff on new features

**Reactive Support:**
- Document issues
- Report bugs promptly
- Provide detailed information
- Follow up on resolutions

**Training:**
- Train new staff
- Update training materials
- Share best practices
- Encourage feedback

---

## Appendix

### System Requirements

**Operating System:**
- Windows 10 (64-bit) or later
- Windows 11 (64-bit) or later

**Hardware:**
- Minimum: 4GB RAM, 20GB disk
- Recommended: 8GB RAM, 50GB disk

**Peripherals:**
- Thermal printer (optional)
- Barcode scanner (optional)
- Cash drawer (optional)

### Keyboard Shortcuts

**Global:**
- Ctrl+C - Copy
- Ctrl+V - Paste
- Alt+F4 - Exit

**Screen-Specific:**
- F5 - Refresh
- Ctrl+P - Print

### File Locations

**Database:**
```
C:\Users\[YourName]\AppData\Local\samindra\samindra.db
```

**Application:**
```
C:\Users\[YourName]\AppData\Local\Programs\samindra\
```

**Logs:**
- Currently no log files
- Planned for future release

### Contact Information

**Support:**
- Phone: 8421470722 (HotelBarDost)
- Support Hours: 9 AM - 10 PM
- Company: Mentark Tech Private Limited

**License:**
- Custom license (contact support for details)
- Annual maintenance: ₹4,000 INR

---

*This guide covers all administrative features of HotelBarDost POS. For general usage, refer to the User Guide. For installation, refer to the Installation Guide.*
