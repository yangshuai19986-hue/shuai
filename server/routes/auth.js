const express = require('express');
const bcrypt = require('bcryptjs');
const { createUser, getUserByUsername, getUserById } = require('../db');
const { generateToken } = require('../middleware/auth');

const router = express.Router();

router.post('/register', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: '用户名和密码不能为空' });
  if (username.length < 2 || username.length > 20) return res.status(400).json({ error: '用户名长度 2-20 位' });
  if (password.length < 4) return res.status(400).json({ error: '密码至少 4 位' });

  const existing = getUserByUsername(username);
  if (existing) return res.status(409).json({ error: '用户名已存在' });

  try {
    const user = createUser(username, password);
    const token = generateToken(user.id);
    res.json({ token, user: { id: user.id, username: user.username, credits: user.credits, role: user.role } });
  } catch (err) {
    res.status(500).json({ error: '注册失败' });
  }
});

router.post('/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: '请输入用户名和密码' });

  const user = getUserByUsername(username);
  if (!user) return res.status(401).json({ error: '用户名或密码错误' });

  const valid = bcrypt.compareSync(password, user.password);
  if (!valid) return res.status(401).json({ error: '用户名或密码错误' });

  const token = generateToken(user.id);
  res.json({ token, user: { id: user.id, username: user.username, credits: user.credits, role: user.role } });
});

module.exports = router;
