const express = require('express');
const { getAllUsers, addCredits, getUserById, getStats, getSystemConfig, setSystemConfig } = require('../db');
const { authMiddleware, adminMiddleware } = require('../middleware/auth');

const router = express.Router();

router.use(authMiddleware, adminMiddleware);

router.get('/users', (req, res) => {
  const users = getAllUsers();
  res.json({ users });
});

router.post('/add-credits', (req, res) => {
  const { userId, amount, remark } = req.body;
  if (!userId || !amount || amount <= 0) return res.status(400).json({ error: '参数错误' });
  const user = addCredits(userId, parseInt(amount), remark || '管理员充值');
  res.json({ user, message: `已给 ${user.username} 充值 ${amount} 积分` });
});

router.get('/config', (req, res) => {
  res.json({
    api_base_url: getSystemConfig('api_base_url'),
    register_bonus: getSystemConfig('register_bonus'),
    generation_cost: getSystemConfig('generation_cost'),
    has_token: !!getSystemConfig('api_token'),
  });
});

router.post('/config', (req, res) => {
  const { key, value } = req.body;
  const allowed = ['api_base_url', 'api_token', 'register_bonus', 'generation_cost'];
  if (!allowed.includes(key)) return res.status(400).json({ error: '不允许修改该配置' });
  setSystemConfig(key, value);
  res.json({ message: '已更新' });
});

router.get('/stats', (req, res) => {
  res.json(getStats());
});

module.exports = router;
