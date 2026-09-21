# Purchase + TP Workflow — GUI Sign-Off

**Date:** 2026-09-19 · **Type:** Live GUI acceptance · **Verdict: PENDING OPERATOR**

---

# Environment

| Field | Value |
|---|---|
| App | samindra 1.0.0 — running Electron instance (dev) |
| Database | Live `%APPDATA%\samindra\samindra.db` — disposable QA purchases only |
| Pre-existing rows | #2 draft (RAJASTHAN LIQUORS LIMITED, TP FL119755-040726/11097, ₹9,300) · #1 confirmed ("4whaethatr", ₹0) |
| Method | Manual operator interaction — no GUI automation channel exists for Electron |
| Prior evidence | 12/12 service-layer tests on real DB copy (`PURCHASE_TP_MANUAL_QA_FINAL.md`), 49/49 focused tests, clean build |

# Test Results

| # | Test | Result | Evidence |
|---|---|---|---|
| 1 | Action visibility per status | ☐ PENDING | |
| 2 | Delete draft (dialog + toast + removal) | ☐ PENDING | |
| 3 | Confirm + Cancel (reversal warning + status) | ☐ PENDING | |
| 4 | Cancelled purchase view | ☐ PENDING | |
| 5 | Reload persistence | ☐ PENDING | |

# Operator Steps

## TEST 1 — Action visibility

Open **Purchases**. Expected per row:

- **Draft** (#2): View · Edit TP · Confirm · **Delete**
- **Confirmed** (#1): View · Edit TP · **Paid** · **Cancel**
- **Paid**: View · Edit TP only — no Delete, no Cancel
- **Cancelled**: View · Edit TP only — no Delete, no Cancel

## TEST 2 — Delete draft

Create a disposable draft (New Purchase → any supplier/item → Save as Draft). Click the red trash icon. Dialog must show supplier · invoice · TP · date · item count · total, titled "Delete Draft Purchase". Confirm → success toast, row disappears, no stuck spinner.

## TEST 3 — Confirm + Cancel

Confirm a disposable draft → status Confirmed, Cancel action appears. Click Cancel → dialog must state stock received will be reversed via reversal movements. Confirm → success toast, status Cancelled, Cancel action gone.

## TEST 4 — Cancelled purchase view

Open the cancelled purchase → status Cancelled, red "stock was reversed via reversal movements" note visible, details intact, no Delete/Cancel in footer.

## TEST 5 — Reload

Restart the app → deleted draft stays gone, cancelled stays Cancelled, confirmed stays Confirmed, list loads normally.

# Screens/Actions Observed

_To be filled by operator._

# Defects

None yet observed.

# Final Verdict

**PENDING** — awaiting the 5-step operator run on the live instance. All underlying behavior already passed real-DB verification; this gate confirms rendering/interaction only.
