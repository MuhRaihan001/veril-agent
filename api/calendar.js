'use strict';

const express = require('express');
const { calendarClient } = require('../src/autonomous/calendar-client');
const { OAuthError } = require('../src/mcp/oauth/errors');

const router = express.Router();

router.get('/schedule', async (req, res) => {
    try {
        const data = await calendarClient.getSchedule({
            accountId: req.query.accountId || 'default',
            calendarId: req.query.calendarId || 'all',
            date: req.query.date || null,
            startDate: req.query.startDate || null,
            endDate: req.query.endDate || null,
            relative: req.query.relative || null,
            query: req.query.q || '',
        });
        res.json({ ok: true, ...data });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

router.get('/today', async (req, res) => {
    try {
        const data = await calendarClient.getTodaySchedule({
            accountId: req.query.accountId || 'default',
            calendarId: req.query.calendarId || 'all',
            date: req.query.date || null,
        });
        res.json({ ok: true, ...data });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

router.get('/events', async (req, res) => {
    try {
        const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 90);
        const timeMin = req.query.timeMin || new Date().toISOString();
        const timeMax = req.query.timeMax || new Date(Date.now() + days * 86400000).toISOString();
        const events = await calendarClient.listEvents({
            accountId: req.query.accountId || 'default',
            calendarId: req.query.calendarId || 'all',
            timeMin,
            timeMax,
            query: req.query.q || '',
            maxResults: Number(req.query.limit) || 25,
        });
        res.json({ ok: true, count: events.length, events });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

router.post('/events', async (req, res) => {
    try {
        const event = await calendarClient.createEvent(req.body || {});
        res.status(201).json({ ok: true, event });
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

router.delete('/events/:eventId', async (req, res) => {
    try {
        const result = await calendarClient.deleteEvent({
            accountId: req.query.accountId || 'default',
            calendarId: req.query.calendarId || 'primary',
            eventId: req.params.eventId,
        });
        res.json(result);
    } catch (err) {
        const status = err instanceof OAuthError ? err.statusCode : 400;
        res.status(status).json(err instanceof OAuthError ? err.toJSON() : { error: err.message });
    }
});

module.exports = router;
