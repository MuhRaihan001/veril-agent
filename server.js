#!/usr/bin/env node
'use strict';

const path = require('path');

try {
    require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });
} catch { /* dotenv optional */ }

const { app } = require('./src/server/app');
const { startServer: bootServer } = require('./src/server/lifecycle');

function startServer(options) {
    return bootServer(app, options);
}

if (require.main === module) {
    startServer().catch(err => {
        console.error('Failed to start Veril Agent:', err);
        process.exit(1);
    });
}

module.exports = { app, startServer };
