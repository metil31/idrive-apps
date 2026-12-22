'use strict';

const { PANEL, ORIGIN, hasPanel } = require('./kit/cluster-panel');
const { AlbumArt } = require('./album-art');
const { labelCard, UNIT } = require('./kit/oem-label');
const { smooth } = require('./kit/indicators');
const { coverLook, GREY } = require('./cover-color');

const HUD_TEXTURE = { w: 200, h: 56, scale: 1 };
const CLUSTER_TEXTURE = { w: 250, h: 68, scale: 2 };
const PLACEMENT = {
    hud: { x: { key: 'positionX', base: 0, min: -180, max: 180 }, y: { key: 'positionY', base: 350, min: 110, max: 440 },
        size: 'hudSize' },
    cluster: { x: { key: 'clusterX', base: 0, min: -900, max: 900 }, y: { key: 'clusterY', base: 85, min: -100, max: 580 },
        size: 'clusterSize' },
};
const HUD = { x: 0, y: 0, w: 800, h: 480 };
const TITLE = { align: 'center', font: 'bold', literal: true };
const ARTIST = { align: 'center', font: 'label', literal: true };
const TITLE_LEFT = { font: 'bold', literal: true };
const ARTIST_LEFT = { font: 'label', literal: true };
// the cover's colour behind the song: a breath of it on the HUD, to leave the road free
const HUD_TINT = 18, CARD_TINT = 34, LINE_REST = [163, 173, 178, 70];
const ROLL_GAP = 40, ROLL_SPEED = 0.04, ROLL_FIRST_MS = 2000, ROLL_REST_MS = 6000;
const OUT_MS = 260, IN_MS = 420, COVER_MS = 350, SHIFT = 36, FRAME_MS = 66;

/**
 * The song's card. look (all optional):
 *   color     the line's colour, [r, g, b]; none: no line
 *   tint      the background's, on top of the card on the cluster
 *   part      how much of the song has played, 0 to 1; null: not known, the line is whole
 *   scroll    pixels a title too long for the card has moved on; null: it ends in "..."
 *   shift     pixels the text stands to the right of its place, coming in
 *   coverIn   0 to 1, the cover coming up; hold: keeps its place free while it is being read
 */
function drawTrack(cv, track, cover, cluster = false, look = {}) {
    const placed = cover || look.hold;
    const titleStyle = placed ? TITLE_LEFT : TITLE, artistStyle = placed ? ARTIST_LEFT : ARTIST;
    const side = cluster ? 48 : 44, gap = cluster ? 12 : 10;
    const coverWidth = placed ? side + gap : 0;
    const width = cv.w - (cluster ? 56 : 16) - coverWidth;
    const titleSize = cluster ? 19 : 18, artistSize = cluster ? 16 : 15;
    const natural = cv.textWidth(track.title, titleSize, titleStyle), rolling = Number.isFinite(look.scroll) && natural > width;
    const title = rolling ? track.title : fitText(cv, track.title, titleSize, width, titleStyle);
    const artist = track.artist ? fitText(cv, track.artist, artistSize, width, artistStyle) : '';
    const textWidth = Math.max(Math.min(width, cv.textWidth(title, titleSize, titleStyle)), cv.textWidth(artist, artistSize, artistStyle));
    const whole = coverWidth + textWidth, left = (cv.w - whole) / 2;
    if (cluster) {
        const cardWidth = Math.ceil(whole) + 18, x = (cv.w - cardWidth) / 2;
        labelCard(cv, x, 3, cardWidth, cv.h - 6);
        if (look.tint) cv.fillRect(x, 5, cardWidth, cv.h - 10, look.tint.concat(CARD_TINT));
    } else if (look.tint) {
        const x = Math.max(0, left - 8), w = Math.min(cv.w, whole + 16), steps = Math.ceil(w / 2);
        for (let step = 0; step < steps; step++) {
            const u = (step + 0.5) / steps, alpha = Math.round(HUD_TINT * Math.min(1, 5 * Math.min(u, 1 - u)));
            cv.fillRect(Math.round(x) + 2 * step, 0, 2, cv.h, look.tint.concat(alpha));
        }
    }
    const shift = look.shift || 0;
    let x = cv.w / 2 + shift;
    if (placed) {
        const imageX = Math.round(left);
        if (cover) {
            cv.drawImage(cover.data, cover.width, cover.height, imageX, (cv.h - side) / 2, side, side);
            if (look.coverIn < 1) cv.fillRect(imageX, (cv.h - side) / 2, side, side, [14, 18, 22, Math.round(255 * (1 - look.coverIn))]);
        }
        x = imageX + side + gap + shift;
    }
    const y = (cv.h - HUD_TEXTURE.h) / 2, titleY = y + (artist ? 22 : 32);
    if (rolling) rollTitle(cv, title, left + coverWidth + shift, titleY, titleSize, width, natural, look.scroll);
    else cv.text(title, x, titleY, titleSize, '#ffffff', titleStyle);
    if (artist) cv.text(artist, x, y + 43, artistSize, cluster ? UNIT : '#dce7f4', artistStyle);
    if (look.color) {
        const from = left + coverWidth, lineY = cv.h - (cluster ? 9 : 3), part = look.part === null || look.part === undefined ? 1 : look.part;
        cv.fillRect(from, lineY, textWidth, 2, LINE_REST);
        cv.fillRect(from, lineY, textWidth * part, 2, look.color.concat(255));
    }
}

/** A long title moving left and coming round again, fading at both ends of its place. */
function rollTitle(cv, title, x, y, size, width, natural, scroll) {
    const k = cv.k || 1, strip = new cv.constructor(width, size + 8, k).clear(), baseline = size + 1;
    strip.text(title, -scroll, baseline, size, '#ffffff', TITLE_LEFT);
    strip.text(title, natural + ROLL_GAP - scroll, baseline, size, '#ffffff', TITLE_LEFT);
    const from = strip.canvas || strip, to = cv.canvas || cv, edge = 8 * k, atX = Math.round(x * k), atY = Math.round((y - baseline) * k);
    for (let row = 0; row < from.h; row++) for (let col = 0; col < from.w; col++) {
        const at = (row * from.w + col) * 4, alpha = from.d[at + 3];
        if (!alpha) continue;
        const inside = Math.min(1, (from.w - col) / edge, scroll > 0 ? (col + 1) / edge : 1);
        to._blend(atX + col, atY + row, [from.d[at], from.d[at + 1], from.d[at + 2], alpha], inside);
    }
}

/** How far a title has rolled after ms on screen: it waits, goes round once, and waits longer. null while it rests. */
function rollAt(ms, natural) {
    const pass = (natural + ROLL_GAP) / ROLL_SPEED, since = ms - ROLL_FIRST_MS;
    if (since < 0) return null;
    const at = since % (pass + ROLL_REST_MS);
    return at < pass ? at * ROLL_SPEED : null;
}

function fitText(cv, text, size, width, opts) {
    if (cv.textWidth(text, size, opts) <= width) return text;
    const chars = Array.from(text);
    let lo = 0, hi = chars.length;
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        const candidate = chars.slice(0, mid).join('') + '...';
        if (cv.textWidth(candidate, size, opts) <= width) lo = mid;
        else hi = mid - 1;
    }
    return chars.slice(0, lo).join('').replace(/\s+$/, '') + '...';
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
    constructor(makeClient, Canvas, ScaledCanvas, artwork = new AlbumArt(), now = Date.now) {
        this.now = now;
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
        this.time = total > 0 && elapsed >= 0 && elapsed <= total && total < 6 * 3600000 ? { elapsed, total, at: this.now() } : null;
    }

    /** How much of the song has played, or null. */
    played() {
        if (!this.time) return null;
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
        const image = this.artwork.get(track, wanted || colored), look = image ? coverLook(image) : null;
        const cover = wanted && look ? look.small : null;
        const style = { color: colored ? look ? look.color : GREY : null, tint: colored && look && look.color !== GREY ? look.color : null, hold: wanted && !cover && this.artwork.needsRetry() };
        this.soon = false;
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

    /** Where a layer stands in the change to another song: { song, opacity, shift }. The old one goes out first. */
    turn(layer, song, now) {
        const name = song.track.title + '|' + song.track.artist;
        if (!layer.song) Object.assign(layer, { song, name, since: now });
        if (layer.name !== name && !layer.leaving) layer.leaving = now;
        if (layer.leaving) {
            const gone = (now - layer.leaving) / OUT_MS;
            if (gone < 1) return { opacity: 1 - smooth(gone), shift: 0 };
            Object.assign(layer, { leaving: null, name, since: now, entering: now, coverAt: null });
        }
        layer.song = song;
        const here = layer.entering ? smooth((now - layer.entering) / IN_MS) : 1;
        if (here >= 1) layer.entering = null;
        return { opacity: here, shift: Math.round(SHIFT * (1 - here)) };
    }

    sync(name, target, rect, track, cover, style) {
        const cluster = name === 'cluster';
        const texture = cluster ? CLUSTER_TEXTURE : HUD_TEXTURE;
        let layer = this.layers[name];
        if (!rect || layer && layer.target !== target) {
            this.drop(name);
            layer = null;
        }
        if (!rect) return;
        if (!layer) {
            // on the HUD the top class, over a theme's own HUD; on the cluster the overlays, as before
            const ref = this.client.image(Object.assign({ target, klass: cluster ? 'overlay' : 'alert', z: cluster ? 11 : 911,
                iw: texture.w * texture.scale, ih: texture.h * texture.scale,
                sampling: cluster ? 'bilinear' : 'nearest', fps: 15, contend: 0, yield: 1 }, rect));
            if (!ref) return;
            layer = this.layers[name] = { ref, target, rect, key: '' };
        } else if (Object.keys(rect).some((key) => rect[key] !== layer.rect[key])) {
            this.client.set(layer.ref, rect);
            layer.rect = rect;
        }
        const now = this.now(), { opacity, shift } = this.turn(layer, { track, cover, style }, now), song = layer.song;
        if (opacity !== (layer.opacity === undefined ? 1 : layer.opacity)) { this.client.set(layer.ref, { opacity: Math.round(opacity * 100) / 100 }); layer.opacity = opacity; }
        if (opacity < 1) this.soon = true;
        if (layer.leaving) return;
        if (song.cover && !layer.coverAt) layer.coverAt = layer.key && !layer.entering ? now : now - COVER_MS;
        const coverIn = song.cover ? Math.round(10 * smooth((now - layer.coverAt) / COVER_MS)) / 10 : 1;
        const natural = this.titleWidth(track.title, cluster), long = natural > texture.w - (cluster ? 56 : 16) - (cover || style.hold ? cluster ? 60 : 54 : 0);
        const scroll = long ? rollAt(now - layer.since, natural) : null, played = this.played();
        // as fine as the line can show it
        const look = { color: style.color, tint: style.tint, hold: style.hold, shift, coverIn, scroll: scroll === null ? null : Math.round(scroll * texture.scale) / texture.scale,
            part: played === null ? null : Math.round(played * 200) / 200 };
        if (long || coverIn < 1) this.soon = true;
        const key = JSON.stringify([track.title, track.artist, cover ? track.cover : null, look]);
        if (layer.key === key) return;
        const cv = cluster ? new this.ScaledCanvas(texture.w, texture.h, texture.scale)
            : new this.Canvas(texture.w, texture.h);
        drawTrack(cv.clear(), track, cover, cluster, look);
        const pixels = cluster ? cv.canvas.d : cv.d;
        const bytes = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
        if (this.client.pixels(layer.ref, null, bytes)) layer.key = key;
    }

    titleWidth(title, cluster) {
        if (!this.ruler) this.ruler = new this.Canvas(1, 1);
        return this.ruler.textWidth(title, cluster ? 19 : 18, TITLE_LEFT);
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

module.exports = { MediaOutput, fitText, drawTrack, rollAt, position, PLACEMENT };
