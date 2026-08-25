# HOTELBARDOST POS â€” COMPLETE PRODUCT REVERSE ENGINEERING & PRODUCT KNOWLEDGE EXTRACTION



You have correctly identified that this repository is **NOT a Hotel Management / Hotel PMS system**.



The repository is a:



> **HotelBarDost Bar & Restaurant Management System / POS**



It is a Windows desktop Electron application built for Indian bars and restaurants.



Your previous repository investigation has already established this with high confidence.



## IMPORTANT



Do NOT continue with the hotel-management analysis.



Do NOT create hotel-related documentation.



Do NOT invent or assume hotel features.



From this point onward, perform a complete reverse-engineering and product-discovery exercise specifically for the **HotelBarDost Bar & Restaurant POS**.



The ultimate goal is to use the resulting product knowledge later to create a professional **marketing and sales website for this software**.



The website will eventually need to explain:



* What Samindra is

* Who it is for

* What problems it solves

* Every major feature

* How the software works

* How restaurants and bars use it

* Why businesses should buy it

* Operational benefits

* Compliance capabilities

* Inventory capabilities

* Billing capabilities

* Reporting capabilities

* User/role management

* Licensing

* Backup

* Pricing/commercial model

* Product differentiators

* Use cases

* Screens/modules

* Customer workflows



Therefore, the objective is:



> **Extract the maximum amount of VERIFIED product, technical, operational, business and marketing knowledge from the repository.**



---



# 1. START WITH THE VERIFIED PRODUCT IDENTITY



Use the following as the initial verified understanding, but continue validating it against the repository:



### Product



**HotelBarDost Bar & Restaurant Management System / HotelBarDost POS**



### Company



**Mentark Tech Private Limited**



### Platform



**Windows desktop application**



### Architecture



**Electron + React + Vite + Tailwind + Zustand + SQLite/sql.js**



### Target market



Primarily:



* Bars

* Restaurants

* Bar & restaurants

* Hospitality food-service businesses

* Indian businesses requiring GST/liquor/excise-related workflows



### Known major capabilities



* Table management

* POS billing

* Order management

* Kitchen orders / KOT

* Bar orders

* Liquor/peg-size billing

* GST

* Liquor excise

* Khata / customer credit

* Menu management

* Bar stock

* Kitchen stock

* Inventory

* Purchases

* Suppliers

* Reports

* Users and roles

* Shifts

* Cash reconciliation

* Excise register

* Backup

* License activation



These are starting points only.



You MUST inspect the repository and determine the complete actual implementation.



---



# 2. COMPLETE REPOSITORY AUDIT



Inspect the entire repository.



Do not rely only on:



* README

* Quick Start Guide

* User Guide

* package.json



Inspect:



* Source code

* React components

* Pages/screens

* Hooks

* State management

* IPC

* Database schema

* Database migrations

* Services

* Utilities

* Configuration

* Electron main process

* Preload

* IPC handlers

* API-like internal interfaces

* Reports

* Printing

* PDF generation

* Receipt generation

* Backup

* Licensing

* Activation

* Authentication

* Authorization

* Inventory

* Billing

* GST

* Excise

* KOT

* Bar orders

* Kitchen orders

* Purchases

* Suppliers

* Shifts

* Diagnostics

* Settings

* Tests

* Scripts

* Assets

* Documentation



Search the entire codebase.



---



# 3. PRODUCT OVERVIEW



Explain Samindra in plain business language.



Answer:



* What is Samindra?

* What kind of business uses it?

* What problem does it solve?

* What operational processes does it manage?

* What does a typical day using Samindra look like?

* What are the major modules?

* Who uses the system?

* What transactions does it manage?

* What business data does it maintain?

* What reports does it provide?

* What compliance workflows does it support?

* What makes it particularly relevant to Indian bars/restaurants?



Create both:



### Technical description



How the application works.



### Business description



How an owner/manager/cashier/kitchen/bar employee experiences and uses it.



---



# 4. COMPLETE FEATURE INVENTORY



This is one of the most important tasks.



Find EVERY actual feature.



Do not stop at obvious modules.



For every feature document:



* Feature name

* Module

* Description

* Business purpose

* Target user/role

* User workflow

* Inputs

* Outputs

* UI screen

* Backend/IPC implementation

* Database entities

* Related features

* Permissions

* Business rules

* Status



Classify each as:



* Core

* Advanced

* Operational

* Financial

* Inventory

* Compliance

* Reporting

* Administrative

* Security

* Licensing

* Backup

* Configuration



---



# 5. TABLE MANAGEMENT



Deeply analyze the table management system.



Determine:



* Table creation

* Table editing

* Table numbering

* Table capacity

* Table status

* Available

* Occupied

* Billing

* Reserved

* Table grouping

* Table transfer

* Table merging

* Split bills

* Multiple orders

* Table-specific orders

* Table-specific billing

* Table history

* Any table layout functionality



For every capability verify actual implementation.



---



# 6. POS / ORDER MANAGEMENT



Reverse engineer the complete ordering process.



Document:



* Creating an order

* Adding items

* Editing quantities

* Removing items

* Modifiers

* Discounts

* Notes

* Item categories

* Order status

* Table association

* Customer association

* Order cancellation

* Order editing

* Reprint

* Hold/resume

* Bill generation

* Payment

* Settlement



Document every relevant workflow.



---



# 7. KITCHEN ORDER / KOT SYSTEM



Deeply investigate KOT functionality.



Determine:



* KOT creation

* KOT printing

* KOT status

* Kitchen queue

* Item routing

* Categories

* Preparation status

* Cancellation

* Reprint

* Order modifications

* Multiple kitchen stations if supported

* Kitchen-specific workflows



Explain the business value.



---



# 8. BAR ORDER SYSTEM



Analyze the bar module separately.



Investigate:



* Bar orders

* Liquor items

* Peg sizes

* Quantity

* Bottle/peg logic

* Measurement units

* Bar pricing

* Liquor categories

* Billing

* Stock deduction

* Bar inventory

* Bar-specific reports

* Bar order tickets

* Bar workflows



Pay special attention to liquor-specific business logic.



---



# 9. LIQUOR / PEG BILLING



This deserves a dedicated analysis.



Find exactly how the software handles:



* Full bottles

* Pegs

* Different peg sizes

* Standard measurements

* Liquor pricing

* Quantity conversion

* Stock deduction

* Complimentary drinks

* Discounts

* Taxes

* Excise

* Billing

* Inventory reconciliation



Document the actual formulas and business rules.



Do not infer industry-standard rules unless they are implemented in code.



---



# 10. GST & TAXATION



Identify all taxation functionality.



Document:



* GST

* CGST

* SGST

* IGST if applicable

* Tax rates

* Tax-inclusive/exclusive pricing

* Tax calculation

* Tax breakdown

* Invoice display

* Tax reports

* Configuration

* Exemptions if implemented



Extract actual formulas from the source code.



---



# 11. LIQUOR EXCISE / COMPLIANCE



Perform a detailed investigation of:



* Excise configuration

* Excise calculations

* Excise register

* Liquor categories

* Liquor movement

* Sales tracking

* Stock tracking

* Compliance reports

* Excise-related fields

* Excise export/printing



Document exactly what the software implements.



Clearly distinguish:



### Software functionality



from



### Legal/compliance interpretation



Do not claim that the software guarantees legal compliance unless the repository explicitly supports such a claim.



---



# 12. KHATA / CREDIT MANAGEMENT



Deeply analyze Khata.



Determine:



* Customer creation

* Credit accounts

* Outstanding balance

* Credit sales

* Payments

* Partial payments

* Ledger

* Transaction history

* Customer balance

* Settlement

* Reports

* Search/filtering

* Credit limits if implemented

* Due dates if implemented



Explain the business use case for Indian restaurant/bar operators.



---



# 13. MENU MANAGEMENT



Document:



* Categories

* Menu items

* Food items

* Drinks

* Liquor

* Pricing

* Units

* Taxes

* Availability

* Item status

* Item configuration

* Bar-specific settings

* Kitchen-specific settings

* Modifiers

* Variants

* Printing configuration



Identify all menu-related fields.



---



# 14. INVENTORY



Reverse engineer the entire inventory system.



Investigate:



* Inventory items

* Categories

* Units

* Opening stock

* Current stock

* Stock movement

* Stock adjustment

* Stock transfer

* Store stock

* Counter stock

* Bar stock

* Kitchen stock

* Wastage

* Consumption

* Sales deduction

* Purchase addition

* Stock reconciliation

* Low-stock alerts

* Stock valuation



Document actual calculations.



---



# 15. BAR STOCK



Analyze bar-specific inventory.



Investigate:



* Bottles

* Pegs

* Units

* Bottle-to-peg conversion

* Opening stock

* Closing stock

* Sales deduction

* Stock movement

* Breakage/wastage

* Complimentary consumption

* Liquor commission if implemented

* Reconciliation

* Reports



Document the actual workflow.



---



# 16. KITCHEN STOCK



Investigate:



* Ingredients

* Units

* Stock

* Purchases

* Consumption

* Adjustments

* Wastage

* Kitchen usage

* Transfers

* Reports



Only document capabilities actually implemented.



---



# 17. PURCHASES & SUPPLIERS



Analyze:



* Supplier creation

* Supplier management

* Purchase orders

* Purchase entries

* Purchase items

* Quantity

* Cost

* Taxes

* Stock updates

* Supplier balances

* Purchase history

* Returns if implemented

* Reports



Document the complete purchase â†’ inventory flow.



---



# 18. BILLING



Reverse engineer the entire billing system.



Document:



* Bill creation

* Bill numbering

* Bill items

* Taxes

* Discounts

* Service charges

* Payments

* Cash

* Card

* UPI

* Other payment methods

* Split payment

* Partial payment

* Credit/Khata

* Refunds

* Void/cancel

* Reprint

* Invoice

* Receipt

* Settlement



Do not assume payment methods. Verify each one.



---



# 19. SHIFTS & CASH MANAGEMENT



Investigate the shift system.



Document:



* Opening shift

* Closing shift

* Cash opening balance

* Cash sales

* Cash adjustments

* Expected cash

* Actual cash

* Variance

* Cash reconciliation

* User assignment

* Shift reports

* Manager approval if implemented



Explain how this helps restaurant/bar owners control cash.



---



# 20. REPORTING & ANALYTICS



Find EVERY report.



For each report:



* Name

* Purpose

* User

* Filters

* Date range

* Metrics

* Data source

* Export format

* Print functionality

* Business value



Look specifically for:



* Sales

* Revenue

* Item sales

* Category sales

* Bar sales

* Kitchen sales

* GST

* Excise

* Inventory

* Purchases

* Supplier

* Khata

* Cash

* Shift

* User

* Tax

* Profit-related metrics

* Stock movement

* Any other report



Do not invent metrics.



---



# 21. USERS, ROLES & PERMISSIONS



The repository appears to contain roles such as:



* Owner

* Manager

* Cashier

* Kitchen

* Bar



Verify all roles.



Create a complete permission matrix.



For every role document:



* Accessible modules

* Actions

* Restrictions

* Approval requirements

* Financial permissions

* Administrative permissions

* Inventory permissions

* Reporting permissions



---



# 22. AUTHENTICATION & SECURITY



Analyze:



* Login

* PIN screen

* Passwords

* Sessions

* User authentication

* Role-based access

* Permissions

* Activation

* Licensing

* Local security

* Database security

* Backup security



Identify security risks.



Never expose actual credentials or secrets.



---



# 23. LICENSE / ACTIVATION SYSTEM



Deeply analyze:



* License activation

* License validation

* License expiry

* Annual maintenance

* Machine/device binding

* Offline activation

* Online validation

* License states

* Grace periods

* Restrictions

* Renewal

* Error handling



Document only what is actually implemented.



---



# 24. BACKUP & RESTORE



Analyze:



* Backup creation

* Backup location

* Backup format

* Automatic backup

* Manual backup

* Restore

* Database export

* Data recovery

* Backup validation

* Backup settings



Explain the business value.



---



# 25. SETTINGS



Inventory every setting.



Group settings into:



* Business

* Billing

* Tax

* Excise

* Inventory

* Printer

* Receipt

* Users

* Security

* Backup

* Licensing

* General



Document every configurable option.



---



# 26. PRINTING & HARDWARE



Investigate all printing functionality.



Identify:



* Receipt printing

* KOT printing

* Bar ticket printing

* Invoice printing

* Reports printing

* Printer configuration

* Multiple printers

* Kitchen printer

* Bar printer

* Receipt printer

* Print templates

* Paper sizes

* Windows printer integration



Also identify hardware dependencies if present.



---



# 27. DESKTOP / ELECTRON ARCHITECTURE



Document:



* Electron main process

* Renderer

* Preload

* IPC

* SQLite/sql.js

* File system

* Local data storage

* Window management

* Auto-update if present

* Installer

* Windows integration



Create a clear architecture explanation.



---



# 28. DATABASE REVERSE ENGINEERING



Create a complete database inventory.



Document every table:



* Table name

* Purpose

* Columns

* Data types

* Primary key

* Foreign keys

* Relationships

* Indexes

* Status fields

* Important constraints

* Business rules



Pay particular attention to:



* users

* categories

* menu_items

* tables

* orders

* order_items

* bills

* kot_tickets

* bar_orders

* bar_order_items

* inventory_items

* stock_movements

* suppliers

* purchases

* purchase_items

* settings

* shifts



Also identify any additional tables.



---



# 29. COMPLETE SCREEN / UI INVENTORY



Find every application screen.



For each:



* Screen name

* File path

* Purpose

* User role

* Features

* Actions

* Forms

* Tables

* Filters

* Modals

* API/IPC calls

* Database entities

* Related screens



Create the complete application sitemap.



---



# 30. COMPLETE IPC / BACKEND INVENTORY



Document every IPC handler.



For each:



* IPC channel

* File

* Purpose

* Input

* Output

* Database operations

* Calling screen

* Permission requirements

* Error handling



Do not omit small handlers.



---



# 31. BUSINESS WORKFLOWS



Document complete end-to-end workflows.



At minimum:



### Restaurant order



Table â†’ Order â†’ KOT â†’ Kitchen â†’ Prepared â†’ Billing â†’ Payment â†’ Settlement



### Bar order



Table â†’ Bar Order â†’ Liquor Selection â†’ Peg/Bottle Calculation â†’ Bar Stock Deduction â†’ Billing â†’ Payment



### Billing



Order â†’ Bill â†’ Tax â†’ Discount â†’ Payment â†’ Receipt â†’ Settlement



### Credit / Khata



Customer â†’ Credit Sale â†’ Ledger â†’ Payment â†’ Outstanding Balance



### Purchase



Supplier â†’ Purchase â†’ Inventory â†’ Stock Update â†’ Supplier Transaction



### Inventory



Opening Stock â†’ Purchase â†’ Consumption/Sale â†’ Adjustment â†’ Closing Stock



### Shift



Opening Cash â†’ Sales â†’ Cash Movement â†’ Closing Cash â†’ Reconciliation



### Excise



Liquor Purchase/Stock â†’ Sales â†’ Excise Calculation/Register â†’ Reporting



Add all other workflows discovered.



---



# 32. BUSINESS RULE EXTRACTION



Extract important rules directly from code.



For example:



* Bill calculation

* Tax calculation

* Discount calculation

* Peg conversion

* Stock deduction

* Inventory updates

* Payment settlement

* Khata balance

* Shift reconciliation

* Excise calculation

* Order status

* Table status

* User permissions

* License validation



For every rule provide:



**Rule**



**Source**



**Plain-English explanation**



**Business impact**



---



# 33. PRODUCT STRENGTHS



Identify the strongest actual capabilities.



Separate them into:



### Core selling points



### Operational advantages



### Compliance-related capabilities



### Financial controls



### Inventory controls



### Management capabilities



### Ease-of-use capabilities



Do not make unsupported claims such as "best", "fastest", "cheapest", etc.



---



# 34. TARGET CUSTOMER SEGMENTS



Determine which businesses are the strongest fit based on the actual implementation.



Investigate:



* Small restaurants

* Mid-size restaurants

* Large restaurants

* Bars

* Bar & restaurants

* Pubs

* Lounges

* CafÃ©s if applicable

* Clubs if applicable

* Hotels with bar/restaurant operations if appropriate

* Cloud kitchens if appropriate

* Multi-outlet businesses if supported



For each:



* Fit

* Relevant features

* Benefits

* Limitations

* Evidence



---



# 35. CUSTOMER PERSONAS



Identify likely users:



* Owner

* Manager

* Cashier

* Bartender

* Kitchen staff

* Inventory manager

* Accountant

* Storekeeper

* Other roles discovered



For each persona document:



* Responsibilities

* Problems

* Samindra features used

* Benefits

* Important reports

* Important workflows



---



# 36. CUSTOMER PAIN POINTS



Translate the actual product capabilities into business problems solved.



Examples to investigate:



* Manual billing

* Billing errors

* Slow table service

* Kitchen communication

* Bar stock leakage

* Inventory mismatch

* Liquor tracking

* Credit/Khata management

* Cash reconciliation

* Purchase tracking

* Supplier management

* GST reporting

* Excise records

* Lack of visibility

* Multiple staff access

* Backup/data loss



Only include pain points that the product genuinely addresses.



---



# 37. FEATURE â†’ BENEFIT MAPPING



Create a major marketing asset.



For every important feature:



| Feature | What it does | Who uses it | Business problem | Business benefit |



Example:



| Feature          | What it does                   | Who uses it     | Business problem      | Business benefit                   |

| ---------------- | ------------------------------ | --------------- | --------------------- | ---------------------------------- |

| Table Management | Tracks table status and orders | Cashier/Manager | Manual table tracking | Better visibility of active tables |



Use actual product functionality.



---



# 38. MARKETING WEBSITE PRODUCT KNOWLEDGE



Create a dedicated marketing knowledge base.



The future website will need sections such as:



## Hero



What is Samindra?



Who is it for?



What is its core value proposition?



## Feature Overview



Group actual features into logical categories.



Potential categories:



* Smart POS Billing

* Table Management

* Kitchen & KOT

* Bar Management

* Liquor Billing

* Inventory

* Purchases

* Khata

* GST & Excise

* Reports

* Staff & Permissions

* Shift Management

* Backup

* Security

* Licensing



Only use categories supported by the repository.



## Benefits



Translate features into business outcomes.



## Use Cases



Create real operational scenarios.



## Personas



Owner, manager, cashier, kitchen, bar, inventory, etc.



## Product Screens



Identify screenshots that would be useful for marketing.



## Demo Flow



Determine the most compelling product demonstration sequence.



---



# 39. MARKETING CLAIM SAFETY



Create a section:



MARKETING CLAIMS â€” VERIFIED VS UNSUPPORTED 



Classify claims as:



### VERIFIED



Directly supported by implementation.



### REASONABLE INTERPRETATION



Business benefit logically derived from implementation.



### UNSUPPORTED



Do not use on the website.



This is extremely important.



Never allow the future marketing website to claim:



* Cloud-based if it is not

* AI-powered if it is not

* Multi-location if not implemented

* Mobile app if not implemented

* Automatic compliance if not verified

* Real-time analytics if not verified

* Unlimited users if not verified

* Unlimited outlets if not verified

* 24/7 support if not verified



---



# 40. COMMERCIAL / LICENSING INFORMATION



Investigate:



* License model

* Annual maintenance

* Activation

* Renewal

* Pricing

* Device limits

* User limits

* Feature limits

* Installation model

* Offline functionality

* Internet requirements

* Support model



The repository documentation already indicates:



Custom license with annual maintenance â‚¹14,000 INR 



Verify this against the repository and document its source.



Do not assume this is current public pricing unless explicitly confirmed.



---



# 41. TECHNICAL ARCHITECTURE



Create a clear architecture document:



User

â†“

Electron

â†“

React Renderer

â†“

Preload

â†“

IPC

â†“

Business Logic

â†“

SQLite/sql.js

â†“

Local Data



Include:



* Data flow

* Authentication flow

* Billing flow

* Inventory flow

* Backup flow

* Licensing flow

* Printing flow



---



# 42. SECURITY & RISK ANALYSIS



Analyze:



* Authentication security

* Local database security

* Sensitive data

* License security

* IPC security

* File-system access

* Backup security

* Input validation

* Authorization

* Secrets

* Electron security configuration

* Dependency risks



Do not expose secrets.



---



# 43. CODE QUALITY & TECHNICAL DEBT



Evaluate:



* Architecture

* Maintainability

* Reusability

* Code duplication

* Error handling

* Testing

* Documentation

* Performance

* Scalability

* Security

* Technical debt



Do not modify the application.



---



# 44. DOCUMENTATION TO CREATE



Create:



/docs/product-discovery/ 



with:



### 01-PRODUCT-OVERVIEW.md



Complete product overview.



### 02-COMPLETE-FEATURE-INVENTORY.md



Every verified feature.



### 03-MODULES.md



All modules.



### 04-USER-ROLES-PERMISSIONS.md



Roles and permissions.



### 05-USER-WORKFLOWS.md



End-to-end workflows.



### 06-SCREEN-INVENTORY.md



Complete UI/screen inventory.



### 07-IPC-INVENTORY.md



Complete IPC/backend inventory.



### 08-DATABASE-ARCHITECTURE.md



Complete database documentation.



### 09-BUSINESS-LOGIC.md



Business rules and calculations.



### 10-INVENTORY-SYSTEM.md



Inventory, bar stock and kitchen stock.



### 11-BILLING-TAX-EXCISE.md



Billing, GST, taxes and excise.



### 12-KHATA-CREDIT-MANAGEMENT.md



Credit/ledger functionality.



### 13-PURCHASES-SUPPLIERS.md



Purchasing and supplier management.



### 14-REPORTS-ANALYTICS.md



Reports and analytics.



### 15-SHIFTS-CASH-MANAGEMENT.md



Shift and cash reconciliation.



### 16-LICENSING-ACTIVATION.md



License and activation.



### 17-BACKUP-RESTORE.md



Backup and restore.



### 18-PRINTING-HARDWARE.md



Printing and hardware.



### 19-INTEGRATIONS.md



External integrations.



### 20-SECURITY-ANALYSIS.md



Security.



### 21-DEPLOYMENT.md



Installation and deployment.



### 22-TECHNOLOGY-STACK.md



Complete technology stack.



### 23-ARCHITECTURE.md



System architecture.



### 24-GAP-ANALYSIS.md



Complete implementation gaps.



### 25-PRODUCT-STRENGTHS.md



Product strengths.



### 26-TARGET-CUSTOMERS.md



Customer segments.



### 27-CUSTOMER-PERSONAS.md



User personas.



### 28-CUSTOMER-PAIN-POINTS.md



Problems solved.



### 29-FEATURE-BENEFIT-MAPPING.md



Feature â†’ benefit mapping.



### 30-MARKETING-PRODUCT-KNOWLEDGE.md



Everything required for the future marketing website.



### 31-MARKETING-CLAIMS-VERIFICATION.md



Verified vs unsupported marketing claims.



### 32-PRODUCT-GLOSSARY.md



Product terminology.



### 33-PRODUCT-SITEMAP.md



Application navigation/sitemap.



### 34-DATA-FLOW.md



Major data flows.



### 35-MASTER-PRODUCT-KNOWLEDGE.md



Single source of truth.



---



# 45. MASTER PRODUCT KNOWLEDGE



The most important deliverable is:



35-MASTER-PRODUCT-KNOWLEDGE.md 



Another AI agent should be able to read this file and understand Samindra without having to inspect the repository from scratch.



It must contain:



1. Product identity

2. Product description

3. Target market

4. Technology

5. Architecture

6. Complete modules

7. Complete feature inventory

8. User roles

9. Permissions

10. Screens

11. Workflows

12. Database

13. IPC

14. Business logic

15. Billing

16. GST

17. Excise

18. Bar management

19. Kitchen management

20. Inventory

21. Purchases

22. Suppliers

23. Khata

24. Shifts

25. Reports

26. Licensing

27. Backup

28. Printing

29. Security

30. Customer personas

31. Customer pain points

32. Feature-benefit mapping

33. Product strengths

34. Product gaps

35. Marketing positioning

36. Verified marketing claims

37. Product glossary



---



# 46. SOURCE TRACEABILITY



Every important conclusion should have a source reference.



Use:



Source: path/to/file 



Where useful include:



* File

* Component/function

* IPC channel

* Database table

* Relevant documentation section



Example:



Source: src/screens/TablesPOS.jsx 



Source: src/ipc/billing.js 



Source: schema.js 



This allows every future marketing claim to be verified.



---



# 47. SECOND-PASS VERIFICATION



After creating the documentation, perform another repository-wide search.



Specifically search for:



* TODO

* FIXME

* TODO features

* Hidden routes

* Admin functionality

* Unused components

* Unused IPC handlers

* Database tables without UI

* UI without backend

* Undocumented reports

* Undocumented printing

* Export functions

* PDF generation

* Email

* Notifications

* License checks

* Activation logic

* Backup logic

* Configuration options

* Feature flags

* Environment variables

* External services

* Hardware integrations

* Receipt templates

* KOT templates

* Bar ticket templates

* Excise-related logic

* GST-related logic

* Stock calculations

* Payment methods



Update the documentation if anything new is discovered.



---



# 48. FINAL REPORT



At the end provide a concise final report:



## Product Identity



What is Samindra?



## Technology



What is it built with?



## Scale



Approximate number of:



* Screens

* Modules

* Database tables

* IPC handlers

* Major features



## Core Capabilities



List the most important features.



## Strongest Selling Points



Based strictly on implementation.



## Target Customers



Who should buy it?



## Key Pain Points Solved



What operational problems does it address?



## Major Workflows



How does the software work operationally?



## Compliance



What GST/excise functionality exists?



## Inventory



What stock functionality exists?



## Commercial Model



What licensing/pricing information was found?



## Gaps



What is incomplete or missing?



## Technical Risks



What should be addressed?



## Marketing Readiness



What information is ready for the future marketing website?



---



# ABSOLUTE RULES



### 1. DO NOT INVENT FEATURES



No evidence = do not claim it exists.



Use:



NOT FOUND 



NOT VERIFIED 



or



PARTIALLY IMPLEMENTED 



---



### 2. DO NOT CONFUSE BUSINESS BENEFIT WITH IMPLEMENTED FUNCTIONALITY



Example:



Do NOT write:



> "Prevents inventory theft."



Instead:



> "Provides stock tracking and movement records that can help operators monitor inventory discrepancies."



Unless stronger functionality is verified.



---



### 3. DO NOT MAKE LEGAL CLAIMS



For GST/excise:



Describe what the software does.



Do not claim:



> "Government-compliant"



unless this can be verified.



---



### 4. DO NOT EXPOSE SECRETS



Never document actual:



* API keys

* Passwords

* Tokens

* License keys

* Private keys

* Database credentials



---



### 5. DO NOT MODIFY PRODUCT CODE



Only create the requested /docs/product-discovery/ documentation.



---



### 6. VERIFY EVERYTHING



The goal is not to produce a large amount of documentation.



The goal is:



> **Produce an accurate, evidence-backed, complete representation of what HotelBarDost POS actually is and does.**



---



# FINAL OBJECTIVE



When this work is complete, we should have enough verified product knowledge to later create a complete commercial website containing:



* Homepage

* Product overview

* Features

* POS page

* Bar management page

* Restaurant management page

* Kitchen/KOT page

* Inventory page

* Billing page

* GST/excise page

* Khata page

* Reports page

* Screens/demo page

* Use cases

* Customer personas

* Benefits

* Pricing

* FAQ

* Contact/sales page

* SEO content

* Sales copy

* Product comparison pages



WITHOUT having to rediscover the application's functionality from the source code again.



**Do not build the marketing website now.**



First create the complete and verified **Samindra Product Knowledge Base**.
