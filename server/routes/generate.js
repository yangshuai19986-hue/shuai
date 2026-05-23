const express = require('express');
const { deductCredits, getSystemConfig, saveGeneration, getUserGenerations, getCreditLogs, getUserById } = require('../db');
const { authMiddleware } = require('../middleware/auth');

const router = express.Router();

router.get('/info', authMiddleware, (req, res) => {
  const user = getUserById(req.user.id);
  res.json({ user: { id: user.id, username: user.username, credits: user.credits, role: user.role } });
});

router.get('/credits', authMiddleware, (req, res) => {
  const user = getUserById(req.user.id);
  res.json({ credits: user.credits });
});

router.get('/history', authMiddleware, (req, res) => {
  const gens = getUserGenerations(req.user.id);
  res.json({ generations: gens.map(g => ({ ...g, images: JSON.parse(g.images || '[]') })) });
});

router.get('/credit-logs', authMiddleware, (req, res) => {
  const logs = getCreditLogs(req.user.id);
  res.json({ logs });
});

router.post('/generate', authMiddleware, async (req, res) => {
  const { prompt, size, resolution, quality, output_format, background, moderation, output_compression, n, image_urls, mask_url } = req.body;
  if (!prompt || !prompt.trim()) return res.status(400).json({ error: '请输入提示词' });

  const costPerGen = parseInt(getSystemConfig('generation_cost') || '1');
  const nCount = Math.min(Math.max(parseInt(n) || 1, 1), 4);
  const totalCost = costPerGen * nCount;

  const deducted = deductCredits(req.user.id, totalCost);
  if (!deducted) return res.status(402).json({ error: '积分不足', credits: req.user.credits });

  const baseUrl = getSystemConfig('api_base_url') || 'https://api.apimart.ai';
  const apiToken = getSystemConfig('api_token');

  if (!apiToken) {
    return res.status(500).json({ error: '系统未配置 API Token，请联系管理员' });
  }

  const payload = {
    model: 'gpt-image-2-official',
    prompt: prompt.trim(),
    size: size || '1:1',
    resolution: resolution || '1k',
    quality: quality || 'low',
    output_format: output_format || 'png',
    background: background || 'auto',
    moderation: moderation || 'auto',
    n: nCount,
  };
  if (output_compression != null && output_compression < 100) payload.output_compression = output_compression;
  if (image_urls && image_urls.length > 0) payload.image_urls = image_urls;
  if (mask_url) payload.mask_url = mask_url;

  try {
    const apiRes = await fetch(baseUrl + '/v1/images/generations', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + apiToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await apiRes.json();

    if (!apiRes.ok) {
      throw new Error(data?.error?.message || `HTTP ${apiRes.status}`);
    }

    let images = [];
    let apiCost = 0;

    if (data?.data?.[0]?.task_id) {
      const taskId = data.data[0].task_id;
      const taskResult = await pollTask(taskId, apiToken, baseUrl);
      apiCost = taskResult.cost || 0;
      images = (taskResult.result?.images || []).flatMap(i => Array.isArray(i.url) ? i.url : [i.url]);
    } else if (data?.data?.[0]?.url) {
      images = data.data.flatMap(i => Array.isArray(i.url) ? i.url : [i.url]);
    } else {
      throw new Error('响应格式异常');
    }

    saveGeneration(req.user.id, prompt.trim(), totalCost, apiCost, images);

    const user = getUserById(req.user.id);
    res.json({ images, cost: apiCost, creditsCost: totalCost, credits: user.credits });
  } catch (err) {
    const user = getUserById(req.user.id);
    return res.status(500).json({ error: err.message, credits: user.credits });
  }
});

async function pollTask(taskId, apiToken, baseUrl, maxWait = 180) {
  const start = Date.now();
  while (true) {
    if ((Date.now() - start) / 1000 > maxWait) throw new Error('生成超时，请稍后查询');
    await new Promise(r => setTimeout(r, 3000));
    const res = await fetch(baseUrl + '/v1/tasks/' + taskId, {
      headers: { 'Authorization': 'Bearer ' + apiToken },
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || '查询失败');
    const task = data.data;
    if (task.status === 'completed') return task;
    if (task.status === 'failed') throw new Error('生成失败');
  }
}

module.exports = router;
