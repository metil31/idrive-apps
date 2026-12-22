'use strict';

// the app's own modules require the kit as ./kit/... (where the build puts it): point those at the runtime here
const Module = require('module'), loadModule = Module._load;
Module._load = function (request, parent, isMain) {
    return loadModule.call(this, request.startsWith('./kit/') ? require('path').join(__dirname, '../runtime', request.slice(6)) : request, parent, isMain);
};

const assert = require('assert');
const EventEmitter = require('events');
const fs = require('fs');
const vm = require('vm');
const { Canvas, ScaledCanvas } = require('../runtime/canvas');
const { conditionOf } = require('../runtime/car');
const { decodeTrack } = require('../../apps/hud_romania/media');
const mediaView = { exports: {} };
vm.runInNewContext(fs.readFileSync(require.resolve('../../apps/hud_romania/media-view'), 'utf8'), {
    module: mediaView, Buffer, Date, setTimeout, clearTimeout,
    require: name => name.startsWith('./kit/') ? require('../runtime/' + name.slice(6)) :
        require('../../apps/hud_romania/' + name.slice(2)),
});
const mediaServicePath = require.resolve('../../apps/hud_romania/media-service');
const mediaService = { exports: {} };
vm.runInNewContext(fs.readFileSync(mediaServicePath, 'utf8'), {
    module: mediaService, clearInterval, setInterval,
    require: name => {
        if (name.startsWith('./kit/')) return require('../runtime/' + name.slice(6));
        if (name === './media-view') return mediaView.exports;
        return require('../../apps/hud_romania/' + name.slice(2));
    },
});
const { startService } = mediaService.exports;
const card = require('../../apps/hud_romania/song-card');
const { fitText } = card;
/** The whole card, as the output puts it together. */
function drawTrack(cv, track, cover, look = {}) {
    const plan = card.planCard(track, !!cover);
    card.paintGround(cv, plan, cover, look);
    card.paintTitle(cv, plan, Number.isFinite(look.scroll) && plan.long ? card.titleStrip(cv, plan, look) : null, Number.isFinite(look.scroll) ? look.scroll : null, look);
    card.paintLine(cv, plan, look.part === undefined ? null : look.part, look);
    return plan;
}
const { AlbumArt } = require('../../apps/hud_romania/album-art');

const song = { title: 'Și dacă', artist: 'Țapinarii' };
const metadata = { currentItemMetadata: [
    { key: 'TITLE', value: { stringValue: song.title } },
    { key: 'ARTIST', value: { stringValue: song.artist } },
] };
assert.deepStrictEqual(decodeTrack(metadata), song);
assert.deepStrictEqual(decodeTrack({ value: { TITLE: song.title, ARTIST: song.artist } }), song);
assert.strictEqual(decodeTrack([{ key: 'ALBUM', value: 'Album' }]), null);
const cv = new Canvas(410, 56), style = { font: 'bold', literal: true };
const fit = fitText(song.title.repeat(12), 18, 394, style);
assert.ok(fit.endsWith('...') && cv.textWidth(fit, 18, style) <= 394);

async function verify() {
    const coverPath = '/tmp/mediaramdisk_hu/covers/cover_wifi_7.jpg';
    const trackWithCover = Object.assign({}, song, { cover: coverPath });
    assert.deepStrictEqual(decodeTrack({ TITLE: song.title, ARTIST: song.artist, COVER_FILE: coverPath }), trackWithCover);
    let loaded = 0;
    const image = { data: Buffer.from([180, 32, 89, 255]), width: 1, height: 1 };
    const art = new AlbumArt(() => { loaded++; return Promise.resolve({ bytes: Buffer.alloc(4), stamp: '1' }); }, () => image);
    assert.strictEqual(art.get(trackWithCover, false), null);
    assert.strictEqual(art.get(Object.assign({}, song, { cover: '/etc/cover.jpg' }), true), null);
    assert.strictEqual(loaded, 0);
    assert.strictEqual(art.get(trackWithCover, true), null);
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(art.get(trackWithCover, true), image);
    const artCanvas = new Canvas(410, 56).clear();
    drawTrack(artCanvas, trackWithCover, image);
    assert.ok(artCanvas.d.some((pixel, i, data) => i % 4 === 0 && pixel === 180 && data[i + 1] === 32));
    const long = { title: song.title.repeat(20), artist: song.artist.repeat(20) };
    const wide = card.planCard(long, true), brief = card.planCard({ title: 'Hi', artist: 'X' }, true);
    assert.ok(wide.long && wide.title.endsWith('...') && wide.artist.endsWith('...') && wide.x + wide.width <= 200 && wide.left >= 0);
    assert.ok(!brief.long && brief.width < 30 && Math.abs(brief.left + brief.x + brief.width - 200) < 1, 'a short one stands in the middle');
    // the same card on both, clear all round; the cluster's has a fine shadow under the text
    const shades = [false, true].map(shade => { const c = new ScaledCanvas(200, 56, 2).clear(); drawTrack(c, song, image, { shade }); return c.canvas.d; });
    const dark = d => { let n = 0; for (let at = 0; at < d.length; at += 4) if (d[at + 3] > 40 && d[at] < 60 && d[at + 1] < 25) n++; return n; };
    assert.ok(dark(shades[0]) === 0 && dark(shades[1]) > 200);
    assert.ok(shades.every(d => d[(3 * 400 + 200) * 4 + 3] === 0), 'no card and no edges behind it');
    // the cover's colour: its liveliest hue; a grey cover gives the labels' grey
    const { coverLook, GREY } = require('../../apps/hud_romania/cover-color');
    const pixels = Buffer.alloc(200 * 200 * 4, 255);
    for (let i = 0; i < 200 * 200; i++) pixels.set(i % 5 ? [90, 92, 91] : [20, 60, 140], i * 4);
    const blue = coverLook({ data: pixels, width: 200, height: 200 });
    assert.ok(blue.color === GREY || blue.color[2] > blue.color[0]);
    for (let i = 0; i < 200 * 200; i++) pixels.set(i % 200 < 100 ? [90, 92, 91] : [20, 60, 140], i * 4);
    const half = coverLook({ data: pixels, width: 200, height: 200 });
    assert.ok(half.color[2] === 215 && half.color[0] < 60 && half.small.width === 96, String(half.color));
    assert.strictEqual(coverLook({ data: Buffer.alloc(400, 128), width: 10, height: 10 }).color, GREY);
    const tinted = new Canvas(200, 56).clear();
    drawTrack(tinted, song, image, { color: [40, 90, 215], tint: [40, 90, 215], part: 0.5 });
    const behind = tinted.d[(5 * 200 + 100) * 4 + 3];
    assert.ok(behind > 0 && behind <= 20, 'only a breath of colour on the HUD: ' + behind);
    // a long title waits, rolls once round, rests
    const { rollAt } = mediaView.exports;
    assert.deepStrictEqual([rollAt(1000, 360), rollAt(2000, 360), rollAt(7000, 360), rollAt(13000, 360)], [null, 0, 200, null]);
    // the line: the cover's colour, the three stripes in XtraBoost
    const lines = [0, 1].map(boost => { const c = new Canvas(200, 56).clear(), plan = drawTrack(c, song, image, { color: [40, 90, 215], part: 1, boost }); return [0.1, 0.5, 0.9].map(u => c.d[(54 * 200 + Math.floor(plan.x + plan.width * u)) * 4]); });
    assert.deepStrictEqual(lines, [[40, 40, 40], [90, 68, 238]]);
    const rolled = [0, 120].map(scroll => { const c = new Canvas(200, 56).clear(); drawTrack(c, long, image, { scroll }); return Buffer.from(c.d); });
    assert.ok(!rolled[0].equals(rolled[1]));
    assert.strictEqual(art.get(Object.assign({}, trackWithCover, { title: 'Altă melodie' }), true), null);
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(art.get(Object.assign({}, trackWithCover, { title: 'Altă melodie' }), true), null);

    let clock = 1000;
    const clients = [], watches = new Map();
    class Renderer extends EventEmitter {
        constructor() {
            super();
            this.frames = []; this.pictures = {}; this.sent = [];
            this.specs = [];
            this.removed = [];
            this.targets = 'map:1088x480,panel:1920x720,hud:800x480';
            clients.push(this);
        }
        connect() { this.emit('ready'); }
        image(spec) { this.spec = spec; this.specs.push(spec); return this.specs.length; }
        // keeps each layer's picture, as the client does, and notes how much was sent
        pixels(ref, rects, bytes) {
            const { iw, ih } = this.specs[ref - 1], whole = rects ? Buffer.from(this.pictures[ref]) : Buffer.from(bytes);
            let from = 0;
            for (const { x, y, w, h } of rects || []) for (let row = y; row < y + h; row++, from += w * 4) bytes.copy(whole, (row * iw + x) * 4, from, from + w * 4);
            assert.strictEqual(whole.length, iw * ih * 4);
            this.pictures[ref] = whole;
            this.sent.push(bytes.length);
            this.frames.push(whole);
            return true;
        }
        set(ref, change) { this.change = change; }
        drop(ref) { this.removed.push(ref); this.dropped = true; }
        close() { this.closed = true; }
        status() { this.asked = true; }
    }
    const values = { enabled: true, positionX: 0, positionY: 350 };
    let changed;
    const media = { available: true, shutdown: () => Promise.resolve() };
    const service = startService({
        signals: { watch: (iface, instance, handlers) => {
            const name = iface.split('.').pop();
            watches.set(name, handlers);
            if (name === 'MediaPlayer') {
                assert.strictEqual(instance, 'CarPlayMedia');
                return Promise.resolve(media);
            }
            return Promise.resolve({ shutdown: () => Promise.resolve() });
        } },
        settings: { get: (key) => values[key], onChange: (fn) => { changed = fn; } },
        log: { warn: (error) => { throw new Error(error); } },
        app: new EventEmitter(),
    }, { Canvas, ScaledCanvas, conditionOf, makeClient: () => new Renderer(), now: () => clock });
    try {
        await new Promise((resolve) => setImmediate(resolve));
        const ready = watches.get('VehicleCondition').VehicleCondition;
        const player = watches.get('MediaPlayer');
        player.currentItemMetadata(metadata);
        player.playerState({ playerState: { name: 'PLAYER_STATE_PLAY' } });
        assert.strictEqual(clients.length, 0);
        ready({ statusConditionVehicle: 'FAHREN' });
        assert.deepStrictEqual(service.track(), song);
        const cr = clients[0];
        assert.deepStrictEqual([cr.spec.x, cr.spec.y, cr.spec.yield, cr.spec.klass, cr.spec.w, cr.spec.iw], [300, 322, 1, 'alert', 200, 200]);
        assert.ok(cr.frames[0].some((pixel, i) => i % 4 === 3 && i >= 27 * 200 * 4 && pixel > 0));
        values.positionX = -120;
        values.positionY = 200;
        changed();
        assert.deepStrictEqual({ ...cr.change }, { x: 180, y: 172, w: 200, h: 56 });
        assert.strictEqual(cr.frames.length, 1, 'changing position reuses the pixels');
        // the line: whole without times, then as far as the song has played, by our own clock between the car's reports
        const last = () => cr.frames[cr.frames.length - 1];
        const played = () => { const d = last(); let n = 0; for (let x = 0; x < 200; x++) if (d[(54 * 200 + x) * 4 + 3] === 255) n++; return n; };
        const whole = played();
        player.currentItemTime({ elapsed: 50000, total: 200000 });
        const quarter = played();
        assert.ok(cr.sent[cr.sent.length - 1] === 200 * 3 * 4, 'only the line is sent');
        clock += 50000; changed();
        assert.ok(whole > 40 && Math.abs(quarter / whole - 0.25) < 0.05 && Math.abs(played() / whole - 0.5) < 0.05, [whole, quarter, played()].join());
        // another song: the line runs empty, the old one goes, the new one comes in from the side with its line at the start
        player.currentItemMetadata({ title: 'Altă melodie', artist: 'Alt artist' });
        cr.change = null;
        clock += 150; changed();
        assert.ok(cr.change === null && played() > 0 && played() < whole * 0.4);
        clock += 250; changed();
        assert.ok(cr.change.opacity > 0.2 && cr.change.opacity < 0.9 && played() === 0);
        clock += 200; changed();
        assert.strictEqual(cr.change.opacity, 0);
        clock += 200; changed();
        const coming = last();
        clock += 400; changed();
        assert.ok(cr.change.opacity === 1 && !coming.equals(last()) && played() === 0, 'and settles in its place');
        player.currentItemTime({ currentItemTime: { elapsed: 4294967295, total: 4294967295 } });
        assert.ok(played() > 40, 'a source without times has a whole line');
        cr.change = null;
        values.hudSize = 150;
        changed();
        assert.strictEqual(cr.change.w, 300, 'even the largest HUD text stays compact');
        values.show = 'both';
        changed();
        assert.ok(!cr.asked, 'media never polls the map status');
        assert.deepStrictEqual([cr.spec.target, cr.spec.x, cr.spec.y], ['panel', 860, 177]);
        assert.deepStrictEqual([cr.spec.iw, cr.spec.ih, cr.spec.sampling], [400, 112, 'bilinear']);
        assert.strictEqual(cr.frames[cr.frames.length - 1][(3 * 400 + 200) * 4 + 3], 0, 'nothing behind the song on the cluster either');
        values.clusterSize = 150;
        changed();
        assert.strictEqual(cr.change.w, 300, 'board media stays narrow at maximum size');
        values.clusterX = -200;
        values.clusterSize = 80;
        changed();
        assert.strictEqual(cr.change.w, 160);
        assert.strictEqual(cr.change.x, 680);
        cr.emit('status', 'layer 8 video of waze-on-cluster on panel, content z 0: stalled');
        assert.strictEqual(cr.removed.length, 0, 'a stalled map does not drop the board layer');
        player.playerState('PLAYER_STATE_PAUSE');
        assert.ok(cr.dropped && cr.closed);
        assert.strictEqual(service.track(), null);
        player.playerState('PLAYER_STATE_PLAY');
        assert.strictEqual(service.track().title, 'Altă melodie');
        media.available = false;
        changed();
        media.available = true;
        changed();
        assert.strictEqual(service.track(), null, 'disconnect drops the old track');
        player.currentItemMetadata(metadata);
        player.playerState('PLAYER_STATE_PLAY');
        values.enabled = false;
        changed();
        assert.strictEqual(service.track(), null);
    } finally { service.stop(); }
}
async function verifyWatchRecovery() {
    let timeout, attempts = 0, available, finish;
    const seen = [];
    const source = fs.readFileSync(require.resolve('../runtime/watch-retry'), 'utf8');
    const isolated = { exports: {} };
    vm.runInNewContext(source, { module: isolated, setTimeout(fn) { timeout = fn; return {}; }, clearTimeout() {} });
    const watcher = isolated.exports.watchRetry({
        async watch(_iface, _instance, _handlers, _log, opts) {
            if (++attempts === 1) return { error: 'provider not ready' };
            available = opts.onAvailability;
            return { shutdown() {}, proxy: { getValue() { return new Promise(resolve => { finish = resolve; }); } } };
        },
    }, 'MediaPlayer', 'CarPlayMedia', { playerState: event => seen.push(event) }, null, { pollMs: 6000 });
    const flush = () => new Promise(resolve => setImmediate(resolve));
    await flush();
    timeout();
    await flush();
    assert.strictEqual(attempts, 2);
    timeout();
    await flush();
    available(false);
    finish('stale');
    await flush();
    assert.deepStrictEqual(seen, []);
    available(true);
    await flush();
    finish('PLAYER_STATE_PLAY');
    await flush();
    assert.deepStrictEqual(seen, ['PLAYER_STATE_PLAY']);
    watcher.stop();
}

verify().then(verifyWatchRecovery).then(() => console.log('Media HUD România: render, source retry and reconnect verified'), (error) => {
    console.error(error);
    process.exitCode = 1;
});
