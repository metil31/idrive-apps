'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const TTL = 120000;
const LIMIT = 512 * 1024;

function createExport(dataDir, filename, changed) {
    let server, timer;

    function stop() {
        clearTimeout(timer);
        if (!server) return;
        const current = server;
        server = null;
        current.close();
    }

    function start() {
        stop();
        let data;
        try {
            const file = path.join(dataDir, filename);
            if (fs.statSync(file).size > LIMIT) throw new Error('size');
            data = fs.readFileSync(file);
            if (!data.length) throw new Error('empty');
        } catch (_) { changed('missing'); return; }
        let addresses;
        try {
            addresses = Object.values(os.networkInterfaces())
                .reduce((all, group) => all.concat(group), [])
                .filter(info => !info.internal && (info.family === 'IPv4' || info.family === 4))
                .map(info => info.address);
        } catch (_) { changed('network'); return; }
        if (!addresses.length) { changed('network'); return; }
        const token = '/' + crypto.randomBytes(12).toString('hex');
        const current = http.createServer((request, response) => {
            if (request.method !== 'GET' || request.url !== token || server !== current) {
                response.writeHead(404);
                response.end();
                return;
            }
            response.writeHead(200, {
                'Content-Type': 'application/octet-stream',
                'Content-Disposition': 'attachment; filename="' + filename + '"',
                'Content-Length': data.length,
                'Cache-Control': 'no-store',
            });
            response.end(data);
        });
        current.setTimeout(5000, socket => socket.destroy());
        server = current;
        current.on('error', () => { if (server === current) { stop(); changed('error'); } });
        current.listen(0, '0.0.0.0', () => {
            if (server !== current) return;
            const port = current.address().port;
            changed('ready', addresses.map(address => 'http://' + address + ':' + port + token));
            timer = setTimeout(() => { stop(); changed('expired'); }, TTL);
            if (timer.unref) timer.unref();
        });
    }

    return { start, stop };
}

module.exports = { createExport };
