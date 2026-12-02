'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const qr = require('./kit/qr');
const { Canvas } = require('./kit/canvas');
const { sourceName } = require('./capture-report');

const VERSION = 11;
const ECL = 'M';
const LIMIT = 512 * 1024;
const WIDTH = 1600, HEIGHT = 520;
const FONT = { font: 'bold', literal: true };

function readCapture(dataDir, filename) {
    const file = path.join(dataDir, filename);
    const size = fs.statSync(file).size;
    if (!size || size > LIMIT) throw new Error('Invalid capture size');
    return fs.readFileSync(file);
}

function qrPages(capture) {
    const encoded = zlib.deflateSync(capture).toString('base64');
    const id = crypto.createHash('sha256').update(capture).digest('hex').slice(0, 8);
    const capacity = qr.capacity(VERSION, ECL) - Buffer.byteLength('MSHORT1 ' + id + ' 0000/0000\n');
    const total = Math.ceil(encoded.length / capacity);
    const pages = [];
    for (let i = 0; i < total; i++) {
        const header = 'MSHORT1 ' + id + ' ' + (i + 1) + '/' + total + '\n';
        pages.push(header + encoded.slice(i * capacity, (i + 1) * capacity));
    }
    return pages;
}

// Keep the manual markers and mode changes visible in a photograph of the screen.
function recentEvents(capture) {
    const events = [];
    for (const line of capture.toString('utf8').trim().split('\n')) {
        let row;
        try { row = JSON.parse(line); } catch (_) { continue; }
        const data = row.details || {};
        const time = (Number(row.ms) / 1000).toFixed(2) + ' s';
        if (row.event === 'manual-marker') events.push(time + '   ' + data.button + ' (marker)');
        if (row.event === 'signal' || row.event === 'button-signal' || row.event === 'unavailable') {
            const name = sourceName(data.source);
            events.push(time + '   ' + name + ' · ' + (data.value || 'unavailable').slice(0, 42));
        }
    }
    return events.slice(-7);
}

function renderPage(pages, index, events, romanian) {
    const canvas = new Canvas(WIDTH, HEIGHT).clear('#101721');
    const code = qr.encode(Buffer.from(pages[index], 'ascii'), { version: VERSION, ecl: ECL });
    const module = 7, margin = 4;
    const size = (code.size + margin * 2) * module;
    const x0 = 30, y0 = Math.floor((HEIGHT - size) / 2);
    canvas.fillRect(x0, y0, size, size, '#ffffff');
    for (let y = 0; y < code.size; y++) {
        for (let x = 0; x < code.size; x++) {
            if (code.get(x, y)) canvas.fillRect(x0 + (x + margin) * module, y0 + (y + margin) * module,
                module, module, '#000000');
        }
    }
    const label = (text, y, size, color) => canvas.text(text, 565, y, size, color, FONT);
    label(romanian ? 'Captura M Shortcuts' : 'M Shortcuts capture', 70, 38, '#ffffff');
    label((romanian ? 'Pagina ' : 'Page ') + (index + 1) + ' / ' + pages.length, 126, 28, '#a4ddff');
    label(romanian ? 'Fotografiaza fiecare cod QR.' : 'Photograph every QR code.', 171, 23, '#ffffff');
    label(romanian ? 'Evenimente recente' : 'Recent events', 229, 25, '#a4ddff');
    events.forEach((event, i) => label(event, 266 + i * 31, 21, '#ffffff'));
    return canvas;
}

module.exports = { readCapture, qrPages, recentEvents, renderPage };
