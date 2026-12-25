'use strict';

const express = require('express');
const { notify, listNotifications } = require('../src/autonomous/notifier');

const router = express.Router();

router.get('/', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    res.json({ notifications: listNotifications(limit) });
});

router.post('/test', async (req, res) => {
    try {
        const entry = await notify({
            title: '🔔 Test Notifikasi Veril Autonomous',
            message: 'Koneksi notifikasi Veril (Telegram / Discord Webhook) berhasil aktif!',
            level: 'success',
            force: true,
        });
        res.json({ ok: true, notification: entry });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
