'use strict';

const fs = require('fs');
const path = require('path');

const FILE = 'm-shortcuts-capture.jsonl';
const DURATION = 90000;
const MAX_ENTRIES = 256;

function captureLog(dataDir, changed) {
    const file = path.join(dataDir, FILE);
    let started = null, timer, error = false, entries = 0;

    function stop(reason) {
        if (started === null) return;
        clearTimeout(timer);
        write('stop', { reason });
        started = null;
        changed();
    }

    function write(event, details) {
        if (started === null) return;
        try {
            fs.appendFileSync(file, JSON.stringify({
                ms: Date.now() - started, event, details,
            }) + '\n');
            entries++;
        } catch (_) {
            error = true;
            started = null;
            clearTimeout(timer);
        }
        changed();
    }

    return {
        start(baseline) {
            if (started !== null) return;
            error = false;
            entries = 0;
            try {
                fs.writeFileSync(file, '', { mode: 0o600 });
                started = Date.now();
                timer = setTimeout(() => stop('timeout'), DURATION);
                if (timer.unref) timer.unref();
                write('start', { baseline });
            } catch (_) { error = true; changed(); }
        },
        add(event, details) {
            if (entries >= MAX_ENTRIES - 1) { stop('limit'); return; }
            write(event, details);
        },
        stop,
        status: () => ({ active: started !== null, entries, error, file: FILE }),
    };
}

module.exports = { captureLog };
