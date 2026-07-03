const { generateActivationKey } = require('../electron/utils/machineId')

const machineId = process.argv[2]

if (!machineId) {
  console.log(
    'Usage: node scripts/generate-key.js MACHINEID'
  )
  console.log(
    'Example: node scripts/generate-key.js A1B2C3D4E5F6G7H8'
  )
  process.exit(1)
}

const key = generateActivationKey(
  machineId.toUpperCase()
)

console.log('\n================================')
console.log('CLIENT ACTIVATION KEY')
console.log('================================')
console.log('Machine ID :', machineId.toUpperCase())
console.log('Key        :', key)
console.log('================================\n')
console.log('Send this key to client on WhatsApp.')
console.log('Keep this script private.\n')
