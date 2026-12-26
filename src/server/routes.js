'use strict';

const path = require('path');
const express = require('express');
const { loadApi } = require('../api-loader');

const PUBLIC_DIR = path.join(__dirname, '../../public');

const PAGE_FILES = {
    '/': 'chat.html',
    '/chat': 'chat.html',
    '/conversations': 'conversations.html',
    '/projects': 'projects.html',
    '/tasks': 'tasks.html',
    '/mcp': 'mcp.html',
    '/integrations': 'integrations.html',
    '/skills': 'skills.html',
    '/memory': 'memory.html',
    '/email': 'email.html',
    '/approvals': 'approvals.html',
    '/activity': 'activity.html',
    '/settings': 'settings.html',
};

function registerRoutes(app) {
    app.get(Object.keys(PAGE_FILES), (req, res) => {
        res.sendFile(path.join(PUBLIC_DIR, 'pages', PAGE_FILES[req.path]));
    });
    app.use(express.static(PUBLIC_DIR));
    loadApi(app, 'api');
}

module.exports = { registerRoutes, PAGE_FILES, PUBLIC_DIR };
