const crypto = require('crypto')

const APP_SECRET = 'SAMINDRA_POS_2024_KARAN'
const machineId = '338D282F52EEBE11'

function generateActivationKey(machineId) {
  const key = crypto
    .createHmac('sha256', APP_SECRET)
    .update(machineId.toUpperCase())
    .digest('hex')
    .substring(0, 32)
    .toUpperCase()

  return key.match(/.{4}/g).join('-')
}

const activationKey = generateActivationKey(machineId)
console.log('Machine ID:', machineId)
console.log('Activation Key:', activationKey)
