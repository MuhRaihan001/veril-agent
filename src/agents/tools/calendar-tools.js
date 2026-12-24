'use strict';

const { calendarClient } = require('../../autonomous/calendar-client');

function registerCalendarTools(registry) {
    registry.register({
        name: 'calendar_get_schedule',
        description: 'Get Google Calendar schedule for ANY specific date (YYYY-MM-DD), date range (startDate..endDate), or relative period (today, tomorrow, yesterday, this_week, next_week, this_month). Use whenever the user asks about their schedule on any date (past, today, or future).',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                date: { type: 'string', description: 'Specific date in YYYY-MM-DD format (e.g. "2026-12-30", "2027-01-15")' },
                startDate: { type: 'string', description: 'Range start date in YYYY-MM-DD format (optional)' },
                endDate: { type: 'string', description: 'Range end date in YYYY-MM-DD format (optional)' },
                relative: { type: 'string', enum: ['today', 'tomorrow', 'yesterday', 'this_week', 'next_week', 'this_month'], description: 'Shortcut relative period if no explicit date is given' },
                query: { type: 'string', description: 'Optional keyword filter' },
                calendarId: { type: 'string', description: 'Calendar ID (default: "all" to include primary + secondary calendars)' },
                accountId: { type: 'string', description: 'Connected Google Calendar OAuth accountId (default: "default")' },
            },
        },
        handler: async ({ date = null, startDate = null, endDate = null, relative = null, query = '', calendarId = 'all', accountId = 'default' } = {}) => {
            return await calendarClient.getSchedule({ accountId, calendarId, date, startDate, endDate, relative, query });
        },
    });

    registry.register({
        name: 'calendar_today',
        description: 'Shortcut to get Google Calendar schedule for today (or a specific YYYY-MM-DD date) across all calendars.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                date: { type: 'string', description: 'Optional date in YYYY-MM-DD format (defaults to today)' },
                calendarId: { type: 'string', description: 'Calendar ID (default: "all")' },
                accountId: { type: 'string', description: 'Connected Google Calendar OAuth accountId (default: "default")' },
            },
        },
        handler: async ({ date = null, calendarId = 'all', accountId = 'default' } = {}) => {
            return await calendarClient.getTodaySchedule({ accountId, calendarId, date });
        },
    });

    registry.register({
        name: 'calendar_list_events',
        description: 'List upcoming Google Calendar events within a time range or search events by keyword across all calendars.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                timeMin: { type: 'string', description: 'Start of range (ISO 8601, defaults to now)' },
                timeMax: { type: 'string', description: 'End of range (ISO 8601, e.g. 7 days from now)' },
                days: { type: 'number', description: 'Shortcut: list events for the next N days (default 7 if timeMax omitted)' },
                query: { type: 'string', description: 'Optional free-text search query' },
                maxResults: { type: 'number', description: 'Maximum events to return (default 20)' },
                calendarId: { type: 'string', description: 'Calendar ID (default: "all")' },
                accountId: { type: 'string', description: 'OAuth accountId (default: "default")' },
            },
        },
        handler: async ({ timeMin = null, timeMax = null, days = 7, query = '', maxResults = 20, calendarId = 'all', accountId = 'default' } = {}) => {
            const startIso = timeMin || new Date().toISOString();
            const endIso = timeMax || new Date(Date.now() + Math.max(1, Number(days) || 7) * 86400000).toISOString();
            const events = await calendarClient.listEvents({
                accountId,
                calendarId,
                timeMin: startIso,
                timeMax: endIso,
                query,
                maxResults,
            });
            return { count: events.length, timeMin: startIso, timeMax: endIso, events };
        },
    });

    registry.register({
        name: 'calendar_list_calendars',
        description: 'List all Google Calendars accessible by the connected account.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                accountId: { type: 'string', description: 'OAuth accountId (default: "default")' },
            },
        },
        handler: async ({ accountId = 'default' } = {}) => {
            const calendars = await calendarClient.listCalendars({ accountId });
            return { count: calendars.length, calendars };
        },
    });

    registry.register({
        name: 'calendar_check_freebusy',
        description: 'Check busy time slots on Google Calendar within a given start/end range to find free time before scheduling.',
        riskLevel: 'read',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                timeMin: { type: 'string', description: 'Range start ISO 8601 timestamp' },
                timeMax: { type: 'string', description: 'Range end ISO 8601 timestamp' },
                calendarIds: { type: 'array', items: { type: 'string' }, description: 'Calendar IDs to check (default: ["primary"])' },
                accountId: { type: 'string', description: 'OAuth accountId (default: "default")' },
            },
            required: ['timeMin', 'timeMax'],
        },
        handler: async ({ timeMin, timeMax, calendarIds = ['primary'], accountId = 'default' } = {}) => {
            return await calendarClient.checkFreeBusy({ accountId, timeMin, timeMax, calendarIds });
        },
    });

    registry.register({
        name: 'calendar_create_event',
        description: 'Create/add a new event or meeting on Google Calendar for ANY date and time. You can pass either ISO `start`/`end` OR `date` ("YYYY-MM-DD") + `startTime`/`endTime` ("HH:MM" in local time).',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                summary: { type: 'string', description: 'Event title' },
                date: { type: 'string', description: 'Local date in YYYY-MM-DD format (e.g. "2026-12-30") — convenient alternative to ISO start' },
                startTime: { type: 'string', description: 'Local start time in HH:MM 24-hour format (e.g. "10:00", "19:30") when using `date`' },
                endTime: { type: 'string', description: 'Local end time in HH:MM 24-hour format (optional, defaults to +1 hour)' },
                start: { type: 'string', description: 'Start ISO 8601 datetime with timezone (e.g. "2026-12-25T10:00:00+08:00") or YYYY-MM-DD for all-day' },
                end: { type: 'string', description: 'End ISO 8601 datetime (defaults to +1 hour if omitted)' },
                description: { type: 'string', description: 'Optional notes/agenda' },
                location: { type: 'string', description: 'Optional location or meeting URL' },
                attendees: { type: 'array', items: { type: 'string' }, description: 'Optional attendee email addresses' },
                allDay: { type: 'boolean', description: 'Set true for an all-day event' },
                calendarId: { type: 'string', description: 'Calendar ID (default: "primary")' },
                accountId: { type: 'string', description: 'OAuth accountId (default: "default")' },
            },
            required: ['summary'],
        },
        handler: async (args = {}) => {
            const event = await calendarClient.createEvent(args);
            return { ok: true, created: true, event };
        },
    });

    registry.register({
        name: 'calendar_update_event',
        description: 'Update or reschedule an existing Google Calendar event by eventId.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                eventId: { type: 'string', description: 'Google Calendar event ID' },
                summary: { type: 'string', description: 'New title (optional)' },
                start: { type: 'string', description: 'New start ISO 8601 datetime or YYYY-MM-DD (optional)' },
                end: { type: 'string', description: 'New end ISO 8601 datetime or YYYY-MM-DD (optional)' },
                description: { type: 'string', description: 'New description (optional)' },
                location: { type: 'string', description: 'New location (optional)' },
                calendarId: { type: 'string', description: 'Calendar ID (default: "primary")' },
                accountId: { type: 'string', description: 'OAuth accountId (default: "default")' },
            },
            required: ['eventId'],
        },
        handler: async (args = {}) => {
            const event = await calendarClient.updateEvent(args);
            return { ok: true, updated: true, event };
        },
    });

    registry.register({
        name: 'calendar_delete_event',
        description: 'Delete an event from Google Calendar by eventId.',
        riskLevel: 'write',
        source: 'builtin',
        inputSchema: {
            type: 'object',
            properties: {
                eventId: { type: 'string', description: 'Google Calendar event ID to delete' },
                calendarId: { type: 'string', description: 'Calendar ID (default: "primary")' },
                accountId: { type: 'string', description: 'OAuth accountId (default: "default")' },
            },
            required: ['eventId'],
        },
        handler: async ({ eventId, calendarId = 'primary', accountId = 'default' } = {}) => {
            return await calendarClient.deleteEvent({ accountId, calendarId, eventId });
        },
    });
}

module.exports = { registerCalendarTools };
