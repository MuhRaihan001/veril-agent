'use strict';

const fs = require('fs');
const path = require('path');
const dbg = require('./autonomous/logger');

function getFilesRecursively(dir) {
    let results = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        if (entry.name.startsWith('_')) continue;
        const fullPath = path.resolve(dir, entry.name);
        if (entry.isDirectory()) {
            results = results.concat(getFilesRecursively(fullPath));
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
            results.push(fullPath);
        }
    }
    return results.sort();
}

/**
 * Dynamically loads Express Router files from `apiFolder` and mounts each one
 * at `/api/<relative-path-without-ext>`.
 *
 * Example:
 *   src/api/projects.js      -> /api/projects
 *   src/api/calendar.js      -> /api/calendar
 *   src/api/nested/foo.js    -> /api/nested/foo
 *
 * Runs synchronously in CommonJS so `const { app } = require('./server')`
 * immediately has every route mounted (important for tests & programmatic use).
 */
function loadApi(app, apiFolder = 'api') {
    const routeDir = path.isAbsolute(apiFolder)
        ? apiFolder
        : path.resolve(__dirname, '..', apiFolder);

    if (!fs.existsSync(routeDir)) {
        dbg.warn('API', `API directory not found: ${routeDir}`);
        return [];
    }

    const routeFiles = getFilesRecursively(routeDir);
    if (routeFiles.length === 0) {
        dbg.warn('API', `No API route files found in: ${routeDir}`);
        return [];
    }

    const loaded = [];
    for (const routePath of routeFiles) {
        const relativePath = path.relative(routeDir, routePath);
        const routeBasePath = `/api/${relativePath.replace(/\.js$/, '').split(path.sep).join('/')}`;

        try {
            const mod = require(routePath);
            const router = mod && mod.default ? mod.default : mod;
            if (typeof router !== 'function') {
                throw new Error(`Module must export an express.Router()`);
            }
            app.use(routeBasePath, router);
            loaded.push(routeBasePath);
        } catch (err) {
            dbg.err('API', `Failed to load route ${routeBasePath}: ${err.message}`);
            throw err;
        }
    }

    dbg.ok('API', `Loaded ${loaded.length} API router(s) from ${path.relative(path.resolve(__dirname, '..'), routeDir)}`);
    return loaded;
}

module.exports = { loadApi, getFilesRecursively };
