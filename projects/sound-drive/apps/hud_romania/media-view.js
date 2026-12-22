'use strict';

const { PANEL, ORIGIN, hasPanel } = require('./kit/cluster-panel');
const { AlbumArt } = require('./album-art');
const { smooth } = require('./kit/indicators');
const { coverLook, GREY } = require('./cover-color');
const card = require('./song-card');

// the same card on both: one pixel a point on the HUD, two on the cluster
const HUD_TEXTURE = { w: card.W, h: card.H, scale: 1 }, CLUSTER_TEXTURE = { w: card.W, h: card.H, scale: 2 };
const PLACEMENT = {
    hud: { x: { key: 'positionX', base: 0, min: -180, max: 180 }, y: { key: 'positionY', base: 350, min: 110, max: 440 },
        size: 'hudSize' },
    cluster: { x: { key: 'clusterX', base: 0, min: -900, max: 900 }, y: { key: 'clusterY', base: 85, min: -100, max: 580 },
        size: 'clusterSize' },
};
const HUD = { x: 0, y: 0, w: 800, h: 480 };
const ROLL_SPEED = 0.04, ROLL_FIRST_MS = 2000, ROLL_REST_MS = 6000;
const DRAIN_MS = 300, OUT_MS = 260, IN_MS = 420, COVER_MS = 350, BOOST_MS = 600, SHIFT = 36, FRAME_MS = 66;

/** How far a title has rolled after ms on screen: it waits, goes round once, and waits longer. null while it rests. */
function rollAt(ms, natural) {
    const pass = (natural + card.ROLL_GAP) / ROLL_SPEED, since = ms - ROLL_FIRST_MS;
    if (since < 0) return null;
    const at = since % (pass + ROLL_REST_MS);
    return at < pass ? at * ROLL_SPEED : null;
}

function bounded(value, fallback, min, max) {
    return Number.isFinite(value) ? Math.round(Math.max(min, Math.min(max, value))) : fallback;
}

function position(settings, axis) {
    return bounded(settings.get(axis.key), axis.base, axis.min, axis.max);
}

function place(area, cx, cy, scale, texture) {
    scale = Math.min(scale, area.w / texture.w, area.h / texture.h);
    const w = Math.round(texture.w * scale), h = Math.round(texture.h * scale);
    if (h < 16) return null;
    return {
        x: Math.max(area.x, Math.min(area.x + area.w - w, Math.round(cx - w / 2))),
        y: Math.max(area.y, Math.min(area.y + area.h - h, Math.round(cy - h / 2))),
        w, h,
    };
}

class MediaOutput {
    constructor(makeClient, Canvas, ScaledCanvas, artwork = new AlbumArt(undefined, null, undefined, coverLook), now = Date.now) {
        this.now = now;
        this.timed = false;     // does the car send this source's times?
        this.time = null;       // { elapsed, total, at }: milliseconds, and when the car said so
        this.timer = null;
        this.makeClient = makeClient;
        this.Canvas = Canvas;
        this.ScaledCanvas = ScaledCanvas;
        this.artwork = artwork;
        this.layers = {};
        this.stop();
    }

    setTime(value) {
        const elapsed = Number(value && value.elapsed), total = Number(value && value.total);
        // the car sends all bits set while a song loads, and a stream has no length
        this.timed = total > 0 && elapsed >= 0 && elapsed <= total && total < 6 * 3600000;
        this.time = this.timed ? { elapsed, total, at: this.now() } : null;
    }

    /** Another song: at its beginning until the car says otherwise, when the last one had its times. */
    newSong() { this.time = null; }

    /** How much of the song has played, or null. */
    played() {
        if (!this.time) return this.timed ? 0 : null;
        const { elapsed, total, at } = this.time;
        return Math.min(1, (elapsed + this.now() - at) / total);
    }

    update(track, settings) {
        clearTimeout(this.timer);
        this.timer = null;
        if (!track) { this.stop(); return; }
        this.last = { track, settings };
        if (!this.client) {
            const client = this.client = this.makeClient();
            client.on('ready', () => {
                if (client !== this.client) return;
                this.ready = true;
                this.update(this.last.track, this.last.settings);
            });
            client.on('disconnected', () => {
                if (client === this.client) this.ready = false;
            });
            client.connect();
        }
        if (!this.ready) return;
        const colored = settings.get('color') !== false, wanted = !!settings.get('albumArt');
        const look = this.artwork.get(track, wanted || colored);
        const cover = wanted && look ? look.small : null;
        const style = { color: colored ? look ? look.color : GREY : null, tint: colored && look && look.color !== GREY ? look.color : null, hold: wanted && !cover && this.artwork.needsRetry() };
        this.soon = false;
        style.boost = this.boosted(!!settings.boost && settings.boost(), this.now());
        const selected = settings.get('show');
        const show = selected === 'cluster' || selected === 'both' ? selected : 'hud';
        const hudPosition = PLACEMENT.hud;
        const hud = show !== 'cluster' && place(HUD,
            400 + position(settings, hudPosition.x), position(settings, hudPosition.y),
            bounded(settings.get(hudPosition.size), 100, 60, 150) / 100, HUD_TEXTURE);
        this.sync('hud', 'hud', hud, track, cover, style);
        if (show === 'hud' || !hasPanel(this.client)) { this.drop('cluster'); this.again(style); return; }

        const cluster = PLACEMENT.cluster;
        const x = PANEL.w / 2 + position(settings, cluster.x);
        const y = ORIGIN.y + position(settings, cluster.y);
        const scale = bounded(settings.get(cluster.size), 100, 60, 150) / 100;
        this.sync('cluster', 'panel', place(PANEL, x, y, scale, CLUSTER_TEXTURE), track, cover, style);
        this.again(style);
    }

    /** The next picture: soon while something moves, now and then for the line. */
    again(style) {
        const wait = this.soon ? FRAME_MS : style.color && this.time ? 1000 : 0;
        if (!wait || !Object.keys(this.layers).length) return;
        this.timer = setTimeout(() => { if (this.last) this.update(this.last.track, this.last.settings); }, wait);
        if (this.timer.unref) this.timer.unref();
    }

    /** Where a layer stands in the change to another song: the line runs empty, the card goes, the next one comes in. */
    turn(layer, song, now) {
        const name = song.track.title + '|' + song.track.artist;
        if (!layer.song) Object.assign(layer, { song, name, since: now });
        if (layer.name !== name && !layer.leaving) layer.leaving = now;
        if (layer.leaving) {
            const gone = now - layer.leaving;
            if (gone < DRAIN_MS + OUT_MS) return { opacity: 1 - smooth((gone - DRAIN_MS) / OUT_MS), shift: 0, left: 1 - smooth(gone / DRAIN_MS) };
            Object.assign(layer, { leaving: null, name, since: now, entering: now, coverAt: null });
        }
        layer.song = song;
        const here = layer.entering ? smooth((now - layer.entering) / IN_MS) : 1;
        if (here >= 1) layer.entering = null;
        return { opacity: here, shift: Math.round(SHIFT * (1 - here)), left: null };
    }

    /** The line's way into the M colours in XtraBoost and back, in steps. */
    boosted(on, now) {
        if (this.boostOn === undefined) Object.assign(this, { boostOn: on, boostAt: now - BOOST_MS });
        if (on !== this.boostOn) Object.assign(this, { boostOn: on, boostAt: now });
        const way = smooth((now - this.boostAt) / BOOST_MS);
        if (way < 1) this.soon = true;
        return Math.round(5 * (on ? way : 1 - way)) / 5;
    }

    sync(name, target, rect, track, cover, style) {
        const cluster = name === 'cluster', texture = cluster ? CLUSTER_TEXTURE : HUD_TEXTURE, k = texture.scale;
        let layer = this.layers[name];
        if (!rect || layer && layer.target !== target) {
            this.drop(name);
            layer = null;
        }
        if (!rect) return;
        if (!layer) {
            // on the HUD the top class, over a theme's own HUD; on the cluster the overlays, as before
            const ref = this.client.image(Object.assign({ target, klass: cluster ? 'overlay' : 'alert', z: cluster ? 11 : 911,
                iw: texture.w * k, ih: texture.h * k,
                sampling: cluster ? 'bilinear' : 'nearest', fps: 15, contend: 0, yield: 1 }, rect));
            if (!ref) return;
            const blank = () => cluster ? new this.ScaledCanvas(texture.w, texture.h, k) : new this.Canvas(texture.w, texture.h);
            layer = this.layers[name] = { ref, target, rect, key: '', ground: blank(), cv: blank() };
        } else if (Object.keys(rect).some((key) => rect[key] !== layer.rect[key])) {
            this.client.set(layer.ref, rect);
            layer.rect = rect;
        }
        const now = this.now(), { opacity, shift, left } = this.turn(layer, { track, cover, style }, now), song = layer.song;
        if (opacity !== (layer.opacity === undefined ? 1 : layer.opacity)) { this.client.set(layer.ref, { opacity: Math.round(opacity * 100) / 100 }); layer.opacity = opacity; }
        if (opacity < 1 || left !== null) this.soon = true;
        if (song.cover && !layer.coverAt) layer.coverAt = layer.key && !layer.entering ? now : now - COVER_MS;
        const coverIn = song.cover ? Math.round(10 * smooth((now - layer.coverAt) / COVER_MS)) / 10 : 1;
        if (coverIn < 1) this.soon = true;
        const look = { color: song.style.color, tint: song.style.tint, boost: song.style.boost, shift, coverIn, shade: cluster };
        this.paint(layer, song, look, k, left, now);
    }

    /** Draws what has changed since the last picture and sends only that. */
    paint(layer, song, look, k, left, now) {
        const { track, cover, style } = song, hold = !!(cover || style.hold);
        const ground = JSON.stringify([track.title, track.artist, cover ? track.cover : null, hold, look.tint, look.shift, look.coverIn]);
        const fresh = layer.key !== ground;
        if (fresh) {
            layer.plan = card.planCard(track, hold);
            layer.strip = null;
            card.paintGround(layer.ground.clear(), layer.plan, cover, look);
        }
        const { plan, cv } = layer, rolled = plan.long && left === null ? rollAt(now - layer.since, plan.natural) : null;
        if (plan.long) this.soon = true;
        const scroll = left === null ? rolled === null ? null : Math.round(rolled * k) / k : layer.scroll;
        const played = left === null ? this.played() : (layer.whole === null ? 1 : layer.whole) * left;
        const part = played === null ? null : Math.round(played * 200) / 200, line = JSON.stringify([part, look.color, look.boost]);
        if (left === null) layer.whole = part;
        const bands = [];
        if (fresh || scroll !== layer.scroll) bands.push('title');
        if (fresh || line !== layer.line) bands.push('line');
        if (!bands.length) return;
        if (scroll !== null && !layer.strip) layer.strip = card.titleStrip(cv, plan, look);
        const from = layer.ground.canvas || layer.ground, to = cv.canvas || cv, row = to.w * 4;
        const areas = bands.map(band => ({ x: 0, y: card.BANDS[band].y * k, w: to.w, h: card.BANDS[band].h * k }));
        if (fresh) to.d.set(from.d);
        else areas.forEach(({ y, h }) => to.d.set(from.d.subarray(y * row, (y + h) * row), y * row));
        if (bands.includes('title')) card.paintTitle(cv, plan, layer.strip, scroll, look);
        if (bands.includes('line')) card.paintLine(cv, plan, part, look);
        const bytes = Buffer.from(to.d.buffer, to.d.byteOffset, to.d.byteLength);
        const sent = fresh ? this.client.pixels(layer.ref, null, bytes) :
            this.client.pixels(layer.ref, areas, Buffer.concat(areas.map(({ y, h }) => bytes.slice(y * row, (y + h) * row))));
        if (sent) Object.assign(layer, { key: ground, scroll, line });
        else layer.key = '';
    }

    drop(name) {
        const layer = this.layers[name];
        if (!layer) return;
        this.client.drop(layer.ref);
        delete this.layers[name];
    }

    stop() {
        clearTimeout(this.timer);
        this.timer = null;
        const client = this.client;
        Object.keys(this.layers).forEach((name) => this.drop(name));
        this.client = null;
        if (client) client.close();
        this.ready = false;
        this.artwork.get(null, false);
    }
}

module.exports = { MediaOutput, rollAt, position, PLACEMENT };
