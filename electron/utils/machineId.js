const crypto = require('crypto')
const os = require('os')

const APP_SECRET = 'SAMINDRA_POS_2024_KARAN'

function getMachineId() {
  // Combine multiple hardware identifiers
  // that don't change on reboot
  const data = [
    os.hostname(),
    os.platform(),
    os.arch(),
    os.cpus()[0]?.model || '',
    os.totalmem().toString(),
    os.userInfo().username,
  ].join('|')

  // Create a stable hash from the hardware data
  return crypto
    .createHash('sha256')
    .update(data)
    .digest('hex')
    .substring(0, 16)
    .toUpperCase()
}

function generateActivationKey(machineId) {
  // Key = HMAC of machineId using app secret
  // This can be verified offline
  const key = crypto
    .createHmac('sha256', APP_SECRET)
    .update(machineId.toUpperCase())
    .digest('hex')
    .substring(0, 32)
    .toUpperCase()

  // Format as XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX
  return key.match(/.{4}/g).join('-')
}

function validateActivationKey(machineId, inputKey) {
  const expected = generateActivationKey(
    machineId.toUpperCase()
  )
  const cleanInput = inputKey
    .replace(/-/g, '')
    .toUpperCase()
  const cleanExpected = expected
    .replace(/-/g, '')
    .toUpperCase()
  return cleanInput === cleanExpected
}

module.exports = {
  getMachineId,
  generateActivationKey,
  validateActivationKey,
}
