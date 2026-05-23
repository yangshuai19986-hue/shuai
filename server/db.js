const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DB_PATH = path.join(__dirname, 'data.db');

let db = null;
let SQL = null;

function getDb() {
  if (!db) throw new Error('Database not initialized');
  return db;
}

async function initDatabase() {
  SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    const buffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(buffer);
  } else {
    db = new SQL.Database();
  }
  db.run('PRAGMA journal_mode=WAL');
  db.run('PRAGMA foreign_keys=ON');
  initTables();
  saveDb();
  console.log('数据库已初始化');
}

function saveDb() {
  try {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(DB_PATH, buffer);
  } catch (e) {
    console.error('保存数据库失败:', e.message);
  }
}

function initTables() {
  const d = getDb();
  d.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    credits INTEGER NOT NULL DEFAULT 100,
    role TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  d.run(`CREATE TABLE IF NOT EXISTS generations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    prompt TEXT NOT NULL,
    credits_cost INTEGER NOT NULL DEFAULT 1,
    api_cost REAL,
    images TEXT,
    status TEXT NOT NULL DEFAULT 'completed',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`);
  d.run(`CREATE TABLE IF NOT EXISTS credit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount INTEGER NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('consume','recharge','admin_add','register_bonus')),
    remark TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`);
  d.run('CREATE INDEX IF NOT EXISTS idx_generations_user ON generations(user_id)');
  d.run('CREATE INDEX IF NOT EXISTS idx_credit_logs_user ON credit_logs(user_id)');
  d.run(`CREATE TABLE IF NOT EXISTS system_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`);

  const insertConfig = d.prepare("INSERT OR IGNORE INTO system_config (key, value) VALUES (?, ?)");
  insertConfig.run('api_base_url', 'https://api.apimart.ai');
  insertConfig.run('api_token', '');
  insertConfig.run('register_bonus', '100');
  insertConfig.run('generation_cost', '1');

  const adminExists = d.exec("SELECT id FROM users WHERE username = 'admin'");
  if (!adminExists.length || !adminExists[0].values.length) {
    const hash = bcrypt.hashSync('admin123', 10);
    d.run('INSERT INTO users (username, password, credits, role) VALUES (?, ?, 999999, ?)', ['admin', hash, 'admin']);
  }
}

function query(sql, params = []) {
  const d = getDb();
  const stmt = d.prepare(sql);
  if (sql.trim().toLowerCase().startsWith('select') || sql.trim().toLowerCase().startsWith('with')) {
    const rows = [];
    stmt.bind(params);
    while (stmt.step()) {
      const row = stmt.getAsObject();
      rows.push(row);
    }
    stmt.free();
    return rows;
  } else {
    const info = stmt.run(params);
    stmt.free();
    saveDb();
    return info;
  }
}

function getOne(sql, params = []) {
  const rows = query(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

function createUser(username, password) {
  const hash = bcrypt.hashSync(password, 10);
  const bonus = parseInt(getSystemConfig('register_bonus') || '100');
  query('INSERT INTO users (username, password, credits) VALUES (?, ?, ?)', [username, hash, bonus]);
  const user = getOne("SELECT id, username, credits, role, created_at FROM users WHERE username = ?", [username]);
  query('INSERT INTO credit_logs (user_id, amount, type, remark) VALUES (?, ?, ?, ?)', [user.id, bonus, 'register_bonus', '注册赠送']);
  return user;
}

function getUserByUsername(username) {
  return getOne('SELECT * FROM users WHERE username = ?', [username]);
}

function getUserById(id) {
  return getOne('SELECT id, username, credits, role, created_at FROM users WHERE id = ?', [id]);
}

function deductCredits(userId, amount) {
  const user = getOne('SELECT credits FROM users WHERE id = ?', [userId]);
  if (!user || user.credits < amount) return false;
  query('UPDATE users SET credits = credits - ? WHERE id = ?', [amount, userId]);
  query('INSERT INTO credit_logs (user_id, amount, type, remark) VALUES (?, ?, ?, ?)', [userId, -amount, 'consume', 'AI 图像生成']);
  return true;
}

function addCredits(userId, amount, remark) {
  query('UPDATE users SET credits = credits + ? WHERE id = ?', [amount, userId]);
  query('INSERT INTO credit_logs (user_id, amount, type, remark) VALUES (?, ?, ?, ?)', [userId, amount, 'admin_add', remark || '管理员充值']);
  return getUserById(userId);
}

function getSystemConfig(key) {
  const row = getOne("SELECT value FROM system_config WHERE key = ?", [key]);
  return row ? row.value : null;
}

function setSystemConfig(key, value) {
  const d = getDb();
  d.run("INSERT OR REPLACE INTO system_config (key, value) VALUES (?, ?)", [key, String(value)]);
  saveDb();
}

function saveGeneration(userId, prompt, creditsCost, apiCost, images) {
  query('INSERT INTO generations (user_id, prompt, credits_cost, api_cost, images) VALUES (?, ?, ?, ?, ?)',
    [userId, prompt, creditsCost, apiCost, JSON.stringify(images)]);
}

function getUserGenerations(userId, limit = 50) {
  return query('SELECT * FROM generations WHERE user_id = ? ORDER BY created_at DESC LIMIT ?', [userId, limit]);
}

function getCreditLogs(userId, limit = 30) {
  return query('SELECT * FROM credit_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?', [userId, limit]);
}

function getAllUsers() {
  return query('SELECT id, username, credits, role, created_at FROM users ORDER BY id');
}

function getStats() {
  const totalUsers = getOne('SELECT COUNT(*) as c FROM users').c;
  const totalGenerations = getOne('SELECT COUNT(*) as c FROM generations').c;
  const totalApiCost = getOne('SELECT COALESCE(SUM(api_cost), 0) as c FROM generations').c;
  const totalCreditsIssued = getOne("SELECT COALESCE(SUM(amount), 0) as c FROM credit_logs WHERE type != 'consume'").c;
  return { totalUsers, totalGenerations, totalApiCost, totalCreditsIssued };
}

module.exports = {
  initDatabase,
  createUser,
  getUserByUsername,
  getUserById,
  deductCredits,
  addCredits,
  getSystemConfig,
  setSystemConfig,
  saveGeneration,
  getUserGenerations,
  getCreditLogs,
  getAllUsers,
  getStats,
};
