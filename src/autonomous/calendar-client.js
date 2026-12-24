'use strict';

/**
 * Lightweight Google Calendar REST API v3 client powered by Veril's OAuth 2.0 Manager.
 * Uses Node.js built-in fetch (zero extra dependencies) with automatic token refresh
 * and 401 retry.
 */
const { oauthManager: defaultOAuthManager } = require('../mcp/providers');

const DEFAULT_CALENDAR_API = 'https://www.googleapis.com/calendar/v3';

function normalizeEvent(ev = {}) {
    const start = ev.start?.dateTime || ev.start?.date || null;
    const end = ev.end?.dateTime || ev.end?.date || null;
    return {
        id: ev.id || null,
        status: ev.status || 'confirmed',
        summary: ev.summary || '(No title)',
        description: ev.description || '',
        location: ev.location || '',
        start,
        end,
        allDay: Boolean(ev.start?.date && !ev.start?.dateTime),
        htmlLink: ev.htmlLink || null,
        hangoutLink: ev.hangoutLink || null,
        organizer: ev.organizer?.email || null,
        attendees: Array.isArray(ev.attendees)
            ? ev.attendees.map(a => ({ email: a.email, responseStatus: a.responseStatus || 'needsAction' }))
            : [],
    };
}

function getLocalTimeZone() {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
        return 'UTC';
    }
}

function buildDayRange(dateStr = null) {
    let base;
    if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr).trim())) {
        const [y, m, d] = String(dateStr).trim().split('-').map(Number);
        base = new Date(y, m - 1, d, 0, 0, 0, 0);
    } else {
        const now = new Date();
        base = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    }
    const end = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 23, 59, 59, 999);
    return {
        timeMin: base.toISOString(),
        timeMax: end.toISOString(),
        dateLabel: base.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    };
}

function buildDateRange({ date = null, startDate = null, endDate = null, relative = null } = {}) {
    const now = new Date();
    const startOfDay = (y, m, d) => new Date(y, m, d, 0, 0, 0, 0);
    const endOfDay = (y, m, d) => new Date(y, m, d, 23, 59, 59, 999);

    if (date && /^\d{4}-\d{2}-\d{2}$/.test(String(date).trim())) {
        return buildDayRange(date);
    }

    if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(String(startDate).trim())) {
        const [sy, sm, sd] = String(startDate).trim().split('-').map(Number);
        const s = startOfDay(sy, sm - 1, sd);
        let e;
        if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(String(endDate).trim())) {
            const [ey, em, ed] = String(endDate).trim().split('-').map(Number);
            e = endOfDay(ey, em - 1, ed);
        } else {
            e = endOfDay(sy, sm - 1, sd);
        }
        return {
            timeMin: s.toISOString(),
            timeMax: e.toISOString(),
            dateLabel: `${startDate}${endDate && endDate !== startDate ? ` s/d ${endDate}` : ''}`,
        };
    }

    const rel = String(relative || '').trim().toLowerCase();
    const y = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();

    if (rel === 'tomorrow' || rel === 'besok') {
        return {
            timeMin: startOfDay(y, m, d + 1).toISOString(),
            timeMax: endOfDay(y, m, d + 1).toISOString(),
            dateLabel: startOfDay(y, m, d + 1).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
        };
    }
    if (rel === 'yesterday' || rel === 'kemarin') {
        return {
            timeMin: startOfDay(y, m, d - 1).toISOString(),
            timeMax: endOfDay(y, m, d - 1).toISOString(),
            dateLabel: startOfDay(y, m, d - 1).toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
        };
    }
    if (rel === 'this_week' || rel === 'minggu_ini') {
        return {
            timeMin: startOfDay(y, m, d).toISOString(),
            timeMax: endOfDay(y, m, d + 6).toISOString(),
            dateLabel: '7 hari ke depan',
        };
    }
    if (rel === 'next_week' || rel === 'minggu_depan') {
        return {
            timeMin: startOfDay(y, m, d + 7).toISOString(),
            timeMax: endOfDay(y, m, d + 13).toISOString(),
            dateLabel: 'Minggu depan',
        };
    }
    if (rel === 'this_month' || rel === 'bulan_ini') {
        const lastDay = new Date(y, m + 1, 0).getDate();
        return {
            timeMin: startOfDay(y, m, 1).toISOString(),
            timeMax: endOfDay(y, m, lastDay).toISOString(),
            dateLabel: now.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' }),
        };
    }

    return buildDayRange(null);
}

class GoogleCalendarClient {
    constructor({ oauthManager = defaultOAuthManager, apiBase = DEFAULT_CALENDAR_API, fetchImpl = fetch } = {}) {
        this.oauthManager = oauthManager;
        this.apiBase = apiBase.replace(/\/$/, '');
        this.fetchImpl = fetchImpl;
    }

    isConnected(accountId = 'default') {
        try {
            const conns = this.oauthManager.listConnections('google-calendar');
            return conns.some(c => c.accountId === accountId && c.status === 'connected');
        } catch {
            return false;
        }
    }

    async _request(accountId, urlPath, { method = 'GET', body = null } = {}) {
        const call = async (token) => this.fetchImpl(`${this.apiBase}${urlPath}`, {
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/json',
                ...(body ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
        });

        let { accessToken } = await this.oauthManager.getValidAccessToken('google-calendar', accountId);
        let res = await call(accessToken);

        if (res.status === 401) {
            const refreshed = await this.oauthManager.forceRefresh('google-calendar', accountId);
            res = await call(refreshed.accessToken);
        }

        if (res.status === 204) return { ok: true };

        const text = await res.text();
        let data = {};
        try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }

        if (!res.ok) {
            throw new Error(data.error?.message || `Google Calendar API HTTP ${res.status}`);
        }
        return data;
    }

    async listCalendars({ accountId = 'default' } = {}) {
        const data = await this._request(accountId, '/users/me/calendarList');
        return (data.items || []).map(c => ({
            id: c.id,
            summary: c.summary,
            primary: Boolean(c.primary),
            selected: c.selected !== false,
            timeZone: c.timeZone || null,
            accessRole: c.accessRole || null,
        }));
    }

    async listEvents({
        accountId = 'default',
        calendarId = 'all',
        timeMin = null,
        timeMax = null,
        query = '',
        maxResults = 25,
    } = {}) {
        const fetchOne = async (calId, calName = null) => {
            const qs = new URLSearchParams();
            qs.set('singleEvents', 'true');
            qs.set('orderBy', 'startTime');
            qs.set('maxResults', String(Math.min(Math.max(Number(maxResults) || 25, 1), 100)));
            if (timeMin) qs.set('timeMin', new Date(timeMin).toISOString());
            if (timeMax) qs.set('timeMax', new Date(timeMax).toISOString());
            if (query) qs.set('q', String(query).trim());

            const data = await this._request(accountId, `/calendars/${encodeURIComponent(calId)}/events?${qs.toString()}`);
            return (data.items || []).map(ev => ({
                ...normalizeEvent(ev),
                calendarId: calId,
                ...(calName ? { calendarName: calName } : {}),
            }));
        };

        if (calendarId && calendarId !== 'all') {
            return fetchOne(calendarId);
        }

        // Always include primary calendar first, then all selected/visible calendars (up to 30)
        let cals = [];
        try {
            cals = await this.listCalendars({ accountId });
        } catch {
            return fetchOne('primary');
        }
        if (!cals.length) return fetchOne('primary');

        const sortedCals = [...cals].sort((a, b) => {
            if (a.primary !== b.primary) return a.primary ? -1 : 1;
            if (a.selected !== b.selected) return a.selected ? -1 : 1;
            return 0;
        });
        const targetCals = sortedCals.filter(c => c.primary || c.selected).slice(0, 30);
        if (!targetCals.some(c => c.primary)) {
            targetCals.unshift({ id: 'primary', summary: 'Primary', primary: true });
        }

        const perCal = await Promise.all(
            targetCals.map(c => fetchOne(c.id, c.summary).catch(() => []))
        );
        const merged = perCal.flat();
        merged.sort((a, b) => new Date(a.start || 0).getTime() - new Date(b.start || 0).getTime());
        return merged.slice(0, Math.min(Math.max(Number(maxResults) || 25, 1), 100));
    }

    async getTodaySchedule({ accountId = 'default', calendarId = 'all', date = null } = {}) {
        return this.getSchedule({ accountId, calendarId, date });
    }

    async getSchedule({
        accountId = 'default',
        calendarId = 'all',
        date = null,
        startDate = null,
        endDate = null,
        relative = null,
        query = '',
    } = {}) {
        const { timeMin, timeMax, dateLabel } = buildDateRange({ date, startDate, endDate, relative });
        const events = await this.listEvents({
            accountId,
            calendarId,
            timeMin,
            timeMax,
            query,
            maxResults: 100,
        });
        return {
            date: date || startDate || new Date().toISOString().slice(0, 10),
            dateLabel,
            timeMin,
            timeMax,
            timeZone: getLocalTimeZone(),
            count: events.length,
            events,
        };
    }

    async createEvent({
        accountId = 'default',
        calendarId = 'primary',
        summary,
        start = null,
        end = null,
        date = null,
        startTime = null,
        endTime = null,
        description = '',
        location = '',
        attendees = [],
        allDay = false,
        timeZone = getLocalTimeZone(),
    } = {}) {
        if (!summary || !String(summary).trim()) throw new Error('summary (event title) is required.');

        // Support convenient `date` ("YYYY-MM-DD") + optional `startTime`/`endTime` ("HH:MM")
        let effectiveStart = start;
        let effectiveEnd = end;
        if (!effectiveStart && date && /^\d{4}-\d{2}-\d{2}$/.test(String(date).trim())) {
            const [y, m, d] = String(date).trim().split('-').map(Number);
            if (startTime && /^\d{1,2}:\d{2}/.test(String(startTime).trim())) {
                const [sh, sm] = String(startTime).trim().split(':').map(Number);
                effectiveStart = new Date(y, m - 1, d, sh, sm, 0, 0).toISOString();
                if (!effectiveEnd && endTime && /^\d{1,2}:\d{2}/.test(String(endTime).trim())) {
                    const [eh, em] = String(endTime).trim().split(':').map(Number);
                    effectiveEnd = new Date(y, m - 1, d, eh, em, 0, 0).toISOString();
                }
            } else {
                effectiveStart = String(date).trim();
                allDay = true;
            }
        }
        if (!effectiveStart) throw new Error('start date/time (or date in YYYY-MM-DD) is required.');

        let startObj;
        let endObj;

        if (allDay || /^\d{4}-\d{2}-\d{2}$/.test(String(effectiveStart).trim())) {
            const startDateStr = String(effectiveStart).trim().slice(0, 10);
            let endDateStr = effectiveEnd ? String(effectiveEnd).trim().slice(0, 10) : '';
            if (!endDateStr || endDateStr <= startDateStr) {
                const [y, m, d] = startDateStr.split('-').map(Number);
                const next = new Date(y, m - 1, d + 1);
                endDateStr = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-${String(next.getDate()).padStart(2, '0')}`;
            }
            startObj = { date: startDateStr };
            endObj = { date: endDateStr };
        } else {
            const sDate = new Date(effectiveStart);
            if (Number.isNaN(sDate.getTime())) throw new Error(`Invalid start date/time: "${effectiveStart}"`);
            const eDate = effectiveEnd ? new Date(effectiveEnd) : new Date(sDate.getTime() + 60 * 60 * 1000);
            if (Number.isNaN(eDate.getTime())) throw new Error(`Invalid end date/time: "${effectiveEnd}"`);
            startObj = { dateTime: sDate.toISOString(), timeZone };
            endObj = { dateTime: eDate.toISOString(), timeZone };
        }

        const payload = {
            summary: String(summary).trim(),
            ...(description ? { description: String(description) } : {}),
            ...(location ? { location: String(location) } : {}),
            start: startObj,
            end: endObj,
            ...(Array.isArray(attendees) && attendees.length
                ? { attendees: attendees.filter(Boolean).map(email => ({ email: String(email).trim() })) }
                : {}),
        };

        const created = await this._request(accountId, `/calendars/${encodeURIComponent(calendarId)}/events`, {
            method: 'POST',
            body: payload,
        });
        return normalizeEvent(created);
    }

    async updateEvent({
        accountId = 'default',
        calendarId = 'primary',
        eventId,
        summary,
        start,
        end,
        description,
        location,
        timeZone = getLocalTimeZone(),
    } = {}) {
        if (!eventId) throw new Error('eventId is required.');
        const patch = {};
        if (summary !== undefined) patch.summary = String(summary).trim();
        if (description !== undefined) patch.description = String(description);
        if (location !== undefined) patch.location = String(location);
        if (start !== undefined) {
            patch.start = /^\d{4}-\d{2}-\d{2}$/.test(String(start).trim())
                ? { date: String(start).trim() }
                : { dateTime: new Date(start).toISOString(), timeZone };
        }
        if (end !== undefined) {
            patch.end = /^\d{4}-\d{2}-\d{2}$/.test(String(end).trim())
                ? { date: String(end).trim() }
                : { dateTime: new Date(end).toISOString(), timeZone };
        }

        const updated = await this._request(
            accountId,
            `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
            { method: 'PATCH', body: patch }
        );
        return normalizeEvent(updated);
    }

    async deleteEvent({ accountId = 'default', calendarId = 'primary', eventId } = {}) {
        if (!eventId) throw new Error('eventId is required.');
        await this._request(
            accountId,
            `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
            { method: 'DELETE' }
        );
        return { ok: true, deleted: true, eventId, calendarId };
    }

    async checkFreeBusy({
        accountId = 'default',
        timeMin,
        timeMax,
        calendarIds = ['primary'],
    } = {}) {
        if (!timeMin || !timeMax) throw new Error('timeMin and timeMax are required.');
        const data = await this._request(accountId, '/freeBusy', {
            method: 'POST',
            body: {
                timeMin: new Date(timeMin).toISOString(),
                timeMax: new Date(timeMax).toISOString(),
                items: calendarIds.map(id => ({ id })),
            },
        });
        const calendars = {};
        for (const [id, info] of Object.entries(data.calendars || {})) {
            calendars[id] = { busy: info.busy || [], errors: info.errors || [] };
        }
        return { timeMin: data.timeMin, timeMax: data.timeMax, calendars };
    }
}

const calendarClient = new GoogleCalendarClient();

module.exports = { GoogleCalendarClient, calendarClient, normalizeEvent };
