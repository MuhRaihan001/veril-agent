'use strict';

const fs = require('fs');
const path = require('path');
const { taskQueue } = require('../task-queue');

class FilesystemWatcherTrigger {
    constructor() {
        this.watchers = new Map();       // id -> { watcher, config }
        this.debounceTimers = new Map(); // key -> Timeout
    }

    start(auto = {}) {
        this.stop();
        const watchers = Array.isArray(auto.watchers) ? auto.watchers : [];
        for (const w of watchers) {
            if (!w || w.enabled === false || !w.path || !w.goalTemplate) continue;
            const target = path.resolve(w.path);
            if (!fs.existsSync(target)) {
                console.warn(`[HAN:WATCH] Path does not exist: ${target}`);
                continue;
            }
            const id = w.id || w.name || `watch_${this.watchers.size + 1}`;
            const debounceMs = Number(w.debounceMs) || 3000;
            try {
                const watcher = fs.watch(target, { recursive: Boolean(w.recursive) }, (eventType, filename) => {
                    const key = `${id}:${filename || ''}`;
                    clearTimeout(this.debounceTimers.get(key));
                    this.debounceTimers.set(key, setTimeout(() => {
                        this.debounceTimers.delete(key);
                        const goal = w.goalTemplate
                            .replace(/\{\{event\}\}/g, String(eventType))
                            .replace(/\{\{file\}\}/g, String(filename || ''))
                            .replace(/\{\{path\}\}/g, target);
                        taskQueue.enqueue({
                            goal,
                            source: `watcher:${id}`,
                            notifyOnComplete: Boolean(w.notifyOnComplete),
                        });
                    }, debounceMs));
                });
                this.watchers.set(id, { watcher, config: w });
            } catch (err) {
                console.warn(`[HAN:WATCH] Failed to watch ${target}: ${err.message}`);
            }
        }
    }

    stop() {
        for (const { watcher } of this.watchers.values()) {
            try { watcher.close(); } catch { /* ignore */ }
        }
        this.watchers.clear();

        for (const timer of this.debounceTimers.values()) {
            clearTimeout(timer);
        }
        this.debounceTimers.clear();
    }

    listWatchers() {
        return Array.from(this.watchers.entries()).map(([id, w]) => ({
            id,
            path: w.config.path,
        }));
    }
}

module.exports = { FilesystemWatcherTrigger };
