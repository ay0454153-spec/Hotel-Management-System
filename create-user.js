const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');

async function createUser() {
  // Database path - hardcoded for Windows
  const dbPath = 'C:\\Users\\sachR\\AppData\\Roaming\\samindra\\samindra.db';

  console.log('Database path:', dbPath);

  // Load database
  if (!fs.existsSync(dbPath)) {
    console.error('Database not found!');
    process.exit(1);
  }

  const dbBuffer = fs.readFileSync(dbPath);
  const SQL = await initSqlJs();
  const db = new SQL.Database(dbBuffer);

  // Check if user already exists
  const checkStmt = db.prepare('SELECT id, name, email FROM users WHERE email=?');
  checkStmt.bind(['hotelbardost@gmail.com']);
  let existingUser = null;
  if (checkStmt.step()) {
    existingUser = checkStmt.getAsObject();
  }
  checkStmt.free();

  if (existingUser) {
    console.log('User already exists:', existingUser);
    console.log('You can login with your existing password.');
    process.exit(0);
  }

  // Create user
  const email = 'hotelbardost@gmail.com';
  const password = 'admin123'; // Default password - change after login
  const name = 'Admin User';
  const role = 'owner';

  const hash = bcrypt.hashSync(password, 10);

  const stmt = db.prepare('INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, ?, 1)');
  stmt.run([name, email, hash, role]);
  stmt.free();

  const userId = db.exec("SELECT last_insert_rowid() as id")[0].values[0][0];
  console.log('User created with ID:', userId);
  console.log('Email:', email);
  console.log('Password:', password);
  console.log('PLEASE CHANGE YOUR PASSWORD AFTER FIRST LOGIN!');

  // Save database
  const newBuffer = db.export();
  fs.writeFileSync(dbPath, newBuffer);

  console.log('Database saved successfully.');
}

createUser().catch(console.error);
