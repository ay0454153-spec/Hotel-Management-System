# Negative Stock Dossier

## Item 6 — Old Monk

- unit: bottles
- bottle_size_ml: 750
- current_stock: -0.98
- store_stock: 0.00
- counter_stock: -0.98
- logical_stock: -0.98
- diff (current - logical): 0.00

### Movements

| id | movement_type | reference_type | reference_id | quantity | created_at |
|----|---------------|----------------|--------------|----------|------------|
| 13 | out | bill | 30 | 0.12 | 2026-08-29 13:03:08 |
| 14 | out | bill | 31 | 0.12 | 2026-08-29 13:03:24 |
| 15 | out | bill | 31 | 0.24 | 2026-08-29 13:03:24 |
| 16 | out | bill | 31 | 0.50 | 2026-08-29 13:03:24 |

### Running balance (from movements, not authoritative)

| movement_id | movement_type | quantity | running_balance |
|-------------|---------------|----------|-----------------|
| 13 | out | 0.12 | -0.12 |
| 14 | out | 0.12 | -0.24 |
| 15 | out | 0.24 | -0.48 |
| 16 | out | 0.50 | -0.98 |

**Conclusion:** The negative `counter_stock` is likely caused by V1 allowing sales to deduct `counter_stock` into the negative range and by the absence of atomic stock checks at billing.

## Item 8 — After Dark

- unit: bottles
- bottle_size_ml: 750
- current_stock: -3.60
- store_stock: 0.00
- counter_stock: -3.60
- logical_stock: -3.60
- diff (current - logical): 0.00

### Movements

| id | movement_type | reference_type | reference_id | quantity | created_at |
|----|---------------|----------------|--------------|----------|------------|
| 3 | out | bill | 14 | 2.00 | 2026-07-04 17:56:38 |
| 4 | out | bill | 14 | 0.12 | 2026-07-04 17:56:38 |
| 5 | out | bill | 17 | 0.12 | 2026-07-04 18:38:25 |
| 6 | out | bill | 17 | 1.00 | 2026-07-04 18:38:25 |
| 11 | out | bill | 25 | 0.24 | 2026-08-29 12:56:46 |
| 18 | out | bill | 33 | 0.12 | 2026-08-29 13:10:24 |

### Running balance (from movements, not authoritative)

| movement_id | movement_type | quantity | running_balance |
|-------------|---------------|----------|-----------------|
| 3 | out | 2.00 | -2.00 |
| 4 | out | 0.12 | -2.12 |
| 5 | out | 0.12 | -2.24 |
| 6 | out | 1.00 | -3.24 |
| 11 | out | 0.24 | -3.48 |
| 18 | out | 0.12 | -3.60 |

**Conclusion:** The negative `counter_stock` is likely caused by V1 allowing sales to deduct `counter_stock` into the negative range and by the absence of atomic stock checks at billing.

## Item 9 — Black Bacardi

- unit: bottles
- bottle_size_ml: 750
- current_stock: -1.00
- store_stock: 0.00
- counter_stock: -1.00
- logical_stock: -1.00
- diff (current - logical): 0.00

### Movements

| id | movement_type | reference_type | reference_id | quantity | created_at |
|----|---------------|----------------|--------------|----------|------------|
| 7 | out | bill | 20 | 1.00 | 2026-07-22 23:32:19 |

### Running balance (from movements, not authoritative)

| movement_id | movement_type | quantity | running_balance |
|-------------|---------------|----------|-----------------|
| 7 | out | 1.00 | -1.00 |

**Conclusion:** The negative `counter_stock` is likely caused by V1 allowing sales to deduct `counter_stock` into the negative range and by the absence of atomic stock checks at billing.

## Item 10 — Blenders Pride

- unit: bottles
- bottle_size_ml: 750
- current_stock: -1.12
- store_stock: 0.00
- counter_stock: -1.12
- logical_stock: -1.12
- diff (current - logical): 0.00

### Movements

| id | movement_type | reference_type | reference_id | quantity | created_at |
|----|---------------|----------------|--------------|----------|------------|
| 1 | out | bill | 2 | 0.12 | 2026-07-04 15:47:34 |
| 2 | out | bill | 2 | 1.00 | 2026-07-04 15:47:34 |

### Running balance (from movements, not authoritative)

| movement_id | movement_type | quantity | running_balance |
|-------------|---------------|----------|-----------------|
| 1 | out | 0.12 | -0.12 |
| 2 | out | 1.00 | -1.12 |

**Conclusion:** The negative `counter_stock` is likely caused by V1 allowing sales to deduct `counter_stock` into the negative range and by the absence of atomic stock checks at billing.

## Item 65 — 8PM

- unit: bottles
- bottle_size_ml: 750
- current_stock: -0.96
- store_stock: 0.00
- counter_stock: -0.96
- logical_stock: -0.96
- diff (current - logical): 0.00

### Movements

| id | movement_type | reference_type | reference_id | quantity | created_at |
|----|---------------|----------------|--------------|----------|------------|
| 8 | out | bill | 22 | 0.12 | 2026-08-12 15:18:39 |
| 9 | out | bill | 25 | 0.12 | 2026-08-29 12:56:46 |
| 10 | out | bill | 25 | 0.24 | 2026-08-29 12:56:46 |
| 12 | out | bill | 28 | 0.12 | 2026-08-29 12:59:31 |
| 19 | out | bill | 39 | 0.12 | 2026-09-16 14:06:12 |
| 20 | out | bill | 39 | 0.24 | 2026-09-16 14:06:12 |

### Running balance (from movements, not authoritative)

| movement_id | movement_type | quantity | running_balance |
|-------------|---------------|----------|-----------------|
| 8 | out | 0.12 | -0.12 |
| 9 | out | 0.12 | -0.24 |
| 10 | out | 0.24 | -0.48 |
| 12 | out | 0.12 | -0.60 |
| 19 | out | 0.12 | -0.72 |
| 20 | out | 0.24 | -0.96 |

**Conclusion:** The negative `counter_stock` is likely caused by V1 allowing sales to deduct `counter_stock` into the negative range and by the absence of atomic stock checks at billing.
