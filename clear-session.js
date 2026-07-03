const fs = require('fs');
const path = require('path');

// Clear Electron app userData storage
const userDataPath = path.join(process.env.APPDATA || path.join(process.env.HOME, '.config'), 'samindra');
console.log('Clearing session data from:', userDataPath);

// Clear localStorage simulation (if any)
const localStoragePath = path.join(userDataPath, 'localStorage.json');
if (fs.existsSync(localStoragePath)) {
  fs.unlinkSync(localStoragePath);
  console.log('Cleared localStorage.json');
}

console.log('Session data cleared. Restart the app.');
