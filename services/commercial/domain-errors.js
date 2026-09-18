// services/commercial/domain-errors.js
// Domain error codes for the V2 commercial domain.

class CommercialDomainError extends Error {
  constructor(code, message, extra = null) {
    super(message);
    this.name = 'CommercialDomainError';
    this.code = code;
    this.extra = extra;
  }
}

function invalidStateTransition(from, to) {
  return new CommercialDomainError(
    'INVALID_STATE_TRANSITION',
    `Invalid order state transition from '${from}' to '${to}'`,
    { from, to }
  );
}

function billAlreadyPaid() {
  return new CommercialDomainError('BILL_ALREADY_PAID', 'Bill has already been fully paid');
}

function billVoided() {
  return new CommercialDomainError('BILL_VOIDED', 'Bill is voided and cannot receive payments');
}

function paymentExceedsTotal(remaining) {
  return new CommercialDomainError(
    'PAYMENT_EXCEEDS_TOTAL',
    `Payment exceeds remaining bill total. Remaining: ${remaining}`,
    { remaining }
  );
}

function insufficientStock(itemId, available, requested) {
  return new CommercialDomainError(
    'INSUFFICIENT_STOCK',
    `Insufficient stock for item ${itemId}: available ${available}, requested ${requested}`,
    { itemId, available, requested }
  );
}

function invalidQuantity(quantity) {
  return new CommercialDomainError('INVALID_QUANTITY', `Invalid quantity: ${quantity}`, { quantity });
}

function invalidPeg(peg) {
  return new CommercialDomainError('INVALID_PEG', `Invalid peg size: ${peg}`, { peg });
}

function invalidBottleSize(size) {
  return new CommercialDomainError('INVALID_BOTTLE_SIZE', `Invalid bottle size: ${size}`, { size });
}

function alreadyConsumed(billItemId) {
  return new CommercialDomainError('ALREADY_CONSUMED', `Bill item ${billItemId} has already been consumed`, { billItemId });
}

function duplicateBill() {
  return new CommercialDomainError('DUPLICATE_BILL', 'Duplicate bill detected');
}

function duplicateRequest(key) {
  return new CommercialDomainError('DUPLICATE_REQUEST', `Duplicate idempotency key: ${key}`, { key });
}

function entityNotFound(type, id) {
  return new CommercialDomainError('ENTITY_NOT_FOUND', `${type} ${id} not found`, { type, id });
}

function alreadyReversed(movementId) {
  return new CommercialDomainError('ALREADY_REVERSED', `Movement ${movementId} has already been reversed`, { movementId });
}

function alreadyCancelled(entityType, id) {
  return new CommercialDomainError('ALREADY_CANCELLED', `${entityType} ${id} has already been cancelled`, { type: entityType, id });
}

function alreadyCollected(billId) {
  return new CommercialDomainError('ALREADY_COLLECTED', `Bill ${billId} has already been collected`, { billId });
}

function invalidField(field) {
  return new CommercialDomainError('INVALID_FIELD', `Invalid field: ${field}`, { field });
}

function invalidAmount(amount) {
  return new CommercialDomainError('INVALID_AMOUNT', `Invalid payment amount: ${amount}`, { amount });
}

module.exports = {
  CommercialDomainError,
  invalidStateTransition,
  billAlreadyPaid,
  billVoided,
  paymentExceedsTotal,
  insufficientStock,
  invalidQuantity,
  invalidPeg,
  invalidBottleSize,
  alreadyConsumed,
  duplicateBill,
  duplicateRequest,
  entityNotFound,
  alreadyReversed,
  alreadyCancelled,
  alreadyCollected,
  invalidField,
  invalidAmount
};
