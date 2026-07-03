const { ipcMain } = require('electron')
const {
  getMachineId,
  validateActivationKey,
} = require('../utils/machineId')

const TRIAL_DAYS = 2

function registerLicenseHandlers() {

  ipcMain.handle('license:getMachineId', () => {
    return getMachineId()
  })

  ipcMain.handle('license:getStatus', () => {
    try {
      const { getDb } = require('../../database/db')
      const db = getDb()
      const machineId = getMachineId()

      // Check if already activated
      const savedKey = db.prepare(
        "SELECT value FROM settings WHERE key='activation_key'"
      ).get()?.value || ''

      if (savedKey) {
        const isValid = validateActivationKey(
          machineId, savedKey
        )
        if (isValid) {
          return { status: 'activated', machineId }
        }
      }

      // Check trial period
      let installDate = db.prepare(
        "SELECT value FROM settings WHERE key='install_date'"
      ).get()?.value

      if (!installDate) {
        // First launch — record install date
        installDate = new Date()
          .toISOString()
          .split('T')[0]
        db.prepare(
          "INSERT OR REPLACE INTO settings (key, value) VALUES ('install_date', ?)"
        ).run(installDate)
      }

      const installed = new Date(installDate)
      const now = new Date()
      const daysPassed = Math.floor(
        (now - installed) / (1000 * 60 * 60 * 24)
      )
      const daysRemaining = Math.max(
        0, TRIAL_DAYS - daysPassed
      )

      if (daysRemaining > 0) {
        return {
          status: 'trial',
          machineId,
          daysRemaining,
          installDate,
        }
      }

      return {
        status: 'expired',
        machineId,
        daysRemaining: 0,
        installDate,
      }

    } catch (e) {
      const machineId = getMachineId()
      return { status: 'expired', machineId }
    }
  })

  ipcMain.handle('license:activate', (_, key) => {
    try {
      const { getDb } = require('../../database/db')
      const db = getDb()
      const machineId = getMachineId()

      if (!key || !key.trim()) {
        return {
          success: false,
          error: 'Please enter an activation key'
        }
      }

      const isValid = validateActivationKey(
        machineId, key.trim()
      )

      if (!isValid) {
        return {
          success: false,
          error: 'Invalid activation key. Please check and try again.'
        }
      }

      db.prepare(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('activation_key', ?)"
      ).run(key.replace(/-/g, '').toUpperCase())

      return { success: true }
    } catch (e) {
      return { success: false, error: e.message }
    }
  })
}

module.exports = { registerLicenseHandlers }
