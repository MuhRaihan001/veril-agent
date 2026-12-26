'use strict';

const express = require('express');
const { requestLogger } = require('./middleware/request-logger');
const { registerRoutes } = require('./routes');

function createApp() {
    const app = express();
    app.use(express.json({ limit: '15mb' }));
    app.use(requestLogger);
    registerRoutes(app);
    return app;
}

const app = createApp();

module.exports = { app, createApp };
