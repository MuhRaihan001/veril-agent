'use strict';

/**
 * Skill usage metrics & observability store (`data/skill-metrics.json`).
 * Never logs or persists sensitive skill body contents.
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_METRICS_FILE = path.join(__dirname, '../../data/skill-metrics.json');

class SkillMetrics {
    constructor(filePath = DEFAULT_METRICS_FILE) {
        this.filePath = filePath;
    }

    _read() {
        if (!fs.existsSync(this.filePath)) return { skills: {}, failedLoads: 0 };
        try {
            const d = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
            return { skills: d.skills || {}, failedLoads: Number(d.failedLoads) || 0 };
        } catch {
            return { skills: {}, failedLoads: 0 };
        }
    }

    _write(data) {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2), 'utf8');
    }

    recordLoad(name, durationMs = 0) {
        const d = this._read();
        const prev = d.skills[name] || { loadCount: 0, totalLoadMs: 0, resourceReads: 0, scriptRuns: 0, lastLoadedAt: null };
        d.skills[name] = {
            ...prev,
            loadCount: prev.loadCount + 1,
            totalLoadMs: prev.totalLoadMs + Math.max(0, Number(durationMs) || 0),
            lastLoadedAt: new Date().toISOString(),
        };
        this._write(d);
    }

    recordLoadFailure(name) {
        const d = this._read();
        d.failedLoads = (d.failedLoads || 0) + 1;
        if (name) {
            const prev = d.skills[name] || { loadCount: 0, totalLoadMs: 0, resourceReads: 0, scriptRuns: 0, failedLoads: 0 };
            d.skills[name] = { ...prev, failedLoads: (prev.failedLoads || 0) + 1 };
        }
        this._write(d);
    }

    recordResourceRead(name) {
        const d = this._read();
        const prev = d.skills[name] || { loadCount: 0, totalLoadMs: 0, resourceReads: 0, scriptRuns: 0, lastLoadedAt: null };
        d.skills[name] = { ...prev, resourceReads: prev.resourceReads + 1 };
        this._write(d);
    }

    recordScriptRun(name) {
        const d = this._read();
        const prev = d.skills[name] || { loadCount: 0, totalLoadMs: 0, resourceReads: 0, scriptRuns: 0, lastLoadedAt: null };
        d.skills[name] = { ...prev, scriptRuns: prev.scriptRuns + 1 };
        this._write(d);
    }

    getForSkill(name) {
        const d = this._read();
        const s = d.skills[name] || {};
        const loadCount = s.loadCount || 0;
        return {
            loadCount,
            lastLoadedAt: s.lastLoadedAt || null,
            resourceReads: s.resourceReads || 0,
            scriptRuns: s.scriptRuns || 0,
            failedLoads: s.failedLoads || 0,
            avgLoadMs: loadCount ? Math.round((s.totalLoadMs || 0) / loadCount) : 0,
        };
    }

    getSummary(allSkills = []) {
        const d = this._read();
        let totalLoads = 0;
        let totalMs = 0;
        const ranked = [];

        for (const [name, s] of Object.entries(d.skills)) {
            totalLoads += s.loadCount || 0;
            totalMs += s.totalLoadMs || 0;
            if (s.loadCount > 0) ranked.push({ name, loadCount: s.loadCount, lastLoadedAt: s.lastLoadedAt });
        }
        ranked.sort((a, b) => b.loadCount - a.loadCount);

        return {
            totalInstalled: allSkills.length,
            enabledCount: allSkills.filter(s => s.active).length,
            totalLoads,
            failedLoads: d.failedLoads || 0,
            avgLoadMs: totalLoads ? Math.round(totalMs / totalLoads) : 0,
            mostUsed: ranked.slice(0, 5),
        };
    }
}

module.exports = { SkillMetrics, DEFAULT_METRICS_FILE };
