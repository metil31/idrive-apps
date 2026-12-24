'use strict';
/**
 * outputs.js - the sign on the head-up display and on the instrument cluster, through cluster-render. Node 8.
 *
 *   const out = new Outputs('speed_limit', log, settings).start();
 *   out.update({ limit, inferred, over } | { limit: null, unknown: true } | null, now);   out.tick(now);   out.stop()
 *
 * Setting "show": cluster | hud | both | off (as Maps on cluster's Show on).
 * Cluster: draws on the full iDrive 7 panel, independently of any map or navigation app.
 * A view with camera: '350 m' (a speed camera ahead) adds the camera pill to the sign's right (sign.js).
 * A view with next: { limit, text: '300 m' } adds the next limit above the sign, partly behind it (next-sign.js).
 * A view with noOvertaking adds that sign under the speed limit on the HUD, beside it on the cluster (pass-sign.js);
 * with passEndAt, when the stretch ended, the sign is struck through and then goes.
 * HUD (800 x 480): beside BMW's own speed (transparent pixels are see-through); it gives way to BMW's pop-ups on the
 * HUD (yield 1), unless setting "hudKeep" keeps it over them (yield 0).
 * Each place has its size and offset settings: hudSize/X/Y, clusterSize/X/Y (the panel). A view
 * { limit: null, unknown: true } shows the "---" sign (setting "noLimit"). A layer with nothing to show is hidden
 * (visible 0): the display is given back after cluster-render's linger (3 s). stop() drops the layers and closes the
 * connection: cluster-render releases the surfaces at once.
 */
const { withVeil } = require('./kit/veil');
const ClusterRender = withVeil(require('./crclient').ClusterRender);
const { drawSign, signWidth, TEXTURE_SCALE } = require('./sign');
const { junctionFrame } = require('./junction-sign');
const { nextFrame, geometry } = require('./next-sign');
const { passFrame, passSize, END_MS, TURN_MS } = require('./pass-sign');

const TARGETS = {
    hud: { w: 800, h: 480, cx: 175, cy: 290, size: 'hudSize', x: 'hudX', y: 'hudY', def: 88 },
    // Keep the previous default close to its position in the central map.
    panel: { w: 1920, h: 720, cx: 816, cy: 525, size: 'clusterSize', x: 'clusterX', y: 'clusterY', def: 110, pillLeft: true },
};
const FADE_MS = 400, END_STEP_MS = 50;
const SHOW_MS = 240;            // a sign coming or going

class Outputs {
    /** opts.cr: options for the cluster-render client ({ path, check }: tests) */
    constructor(appId, log, settings, opts) {
        this.appId = appId;
        this.crOpts = (opts && opts.cr) || undefined;
        this.showMs = opts && opts.showMs !== undefined ? opts.showMs : SHOW_MS;
        this.showTimer = null;
        this.log = log || { info() {}, warn() {} };
        this.settings = settings;
        this.cr = null;
        this.layers = {};           // HUD and panel images, including priority signs
        this.panelAvailable = false;
        this.targets = {};          // target -> { state, holder, reason }
        this.layerStates = {};      // ref -> state
        this.view = null;
        this.junction = null;
        this.fade = null;
        this.fadeTimer = null;
        this.endTimer = null;
        this.refused = '';
    }

    start() {
        if (this.cr) return this;
        const cr = this.cr = new ClusterRender(this.appId, this.log, this.crOpts).start();
        cr.on('ready', () => {
            this.layers = {};
            this.panelAvailable = cr.targets.split(',').includes('panel:1920x720');
            this._apply(Date.now());
        });
        cr.on('down', () => {
            Object.keys(this.layers).forEach((key) => cr.drop(this.layers[key].ref));
            this.layers = {};
            this.layerStates = {};
            this.targets = {};
            this.panelAvailable = false;
        });
        cr.on('target', (m) => {
            this.targets[m.target] = { state: m.state, holder: m.holder || '', reason: m.reason || '' };
        });
        cr.on('layer', (m) => { this.layerStates[m.ref] = m.state + (m.reason ? ' (' + m.reason + ')' : ''); });
        cr.on('refused', (m) => { this.refused = (m.op || '') + ': ' + (m.reason || ''); this.log.warn('cluster-render refused ' + this.refused); });
        return this;
    }

    stop() {
        clearTimeout(this.endTimer);
        this.endTimer = null;
        clearTimeout(this.fadeTimer);
        clearInterval(this.showTimer);
        this.showTimer = null;
        this.fadeTimer = this.fade = this.junction = null;
        if (!this.cr) return;
        const cr = this.cr;
        this.cr = null;
        Object.keys(this.layers).forEach((k) => { try { cr.drop(this.layers[k].ref); } catch (e) { /* gone */ } });
        this.layers = {};
        this.layerStates = {};
        this.targets = {};
        this.panelAvailable = false;
        try { cr.close(); } catch (e) { /* gone */ }
    }

    /** Place the sign and its optional camera pill within the selected display. */
    _where(t, camera) {
        const s = this.settings, T = TARGETS[t];
        const size = Number(s.get(T.size)) || T.def, W = signWidth(size, camera);
        const dx = Number(s.get(T.x)) || 0, dy = Number(s.get(T.y)) || 0;
        const baseX = Math.max(0, Math.min(T.w - size, Math.round(T.cx + dx - size / 2)));
        const pillLeft = T.pillLeft && baseX >= W - size;
        const x = Math.max(0, Math.min(T.w - W, baseX - (pillLeft ? W - size : 0)));
        const y = Math.max(0, Math.min(T.h - size, Math.round(T.cy + dy - size / 2)));
        return { size, W, x, y, pillLeft };
    }

    _wanted(t) {
        const show = this.settings.get('show');
        if (t === 'hud') return show === 'hud' || show === 'both';
        return (show === 'cluster' || show === 'both') && this.panelAvailable;
    }

    /** Show this (or nothing). */
    update(view, now) {
        this.view = view;
        this._apply(now || Date.now());
    }

    setJunction(item, now) {
        const target = item ? 1 : 0;
        const previous = this.fade ? this.fade.to : 0;
        if (target !== previous) {
            this.fade = { from: this._blend(now), to: target, at: now };
            this._animateFade();
        }
        if (item) this.junction = item;
    }

    _blend(now) {
        if (!this.fade) return 0;
        const { from, to, at } = this.fade;
        const progress = Math.max(0, Math.min(1, (now - at) / FADE_MS));
        return from + (to - from) * progress;
    }

    _animateFade() {
        if (this.fadeTimer) return;
        this.fadeTimer = setTimeout(() => {
            this.fadeTimer = null;
            const now = Date.now();
            if (!this.fade.to && now - this.fade.at >= FADE_MS) this.fade = this.junction = null;
            this._apply(now);
            if (this.fade && now - this.fade.at < FADE_MS) this._animateFade();
        }, 50);
    }

    _apply(now = Date.now()) {
        const cr = this.cr;
        if (!cr || !cr.ready) return;
        if (cr.veil) cr.veil(!!this.settings.veiled && this.settings.veiled());
        const blend = this._blend(now);
        ['hud', 'panel'].forEach((t) => {
            let L = this.layers[t];
            const setting = t === 'hud' ? 'junctionHud' : 'junctionCluster';
            const priority = blend && this.junction && this._wanted(t) &&
                (this.junction.demo || this.settings.get(setting) === true) ? blend : 0;
            const yld = t === 'hud' && this.settings.get('hudKeep') ? 0 : 1;
            const alpha = this._applyJunction(t, priority, yld) ? 1 - priority : 1;
            const view = this.view || (this.junction && this.junction.demo && priority ? { limit: null, unknown: true } : null);
            const show = !!(alpha && view && (view.limit || view.unknown) && this._wanted(t));
            const cam = show ? view.camera || '' : '';
            const w = show ? this._where(t, cam) : null;
            const place = w && { x: w.x, y: w.y, w: w.W, h: w.size };
            this._applyNext(t, show && alpha === 1 && !cam && !view.demo ? view.next : null, w, yld);
            const ended = view && view.passEndAt !== undefined && !view.noOvertaking ? now - view.passEndAt : null;
            const ending = ended !== null && ended >= 0 && ended < END_MS && !!this.layers[t + 'Pass'];
            if (ending) this._animateEnd();
            this._applyPass(t, show && alpha === 1 && (!!view.noOvertaking || ending), ending ? Math.min(ended, TURN_MS) : undefined, w, yld, show && !cam && !!view.next);
            if (!place) {
                if (L) this._reveal(L, false);
                return;
            }
            // the pixels only when the picture changes (limit, size, default, over, the camera's distance step): not
            // on every tick
            const key = [view.limit, w.size, !!view.inferred, !!view.over, !!view.demo, cam, w.pillLeft].join(':');
            const sign = L && L.size === w.size && L.W === w.W && L.key === key ? null
                : drawSign(view.limit, { size: w.size, inferred: view.inferred, over: view.over, demo: view.demo, camera: cam, pillLeft: w.pillLeft });
            const level = this._startLevel(L);
            if (L && (L.size !== w.size || L.W !== w.W)) {
                cr.drop(L.ref);
                delete this.layerStates[L.ref];
                L = null;
            }
            if (!L) {
                // on the HUD the top class, over a theme's own HUD; on the cluster the overlays, as before
                const ref = cr.image(Object.assign({ target: t, class: t === 'hud' ? 'alert' : 'overlay', z: (t === 'hud' ? 900 : 0) + 20, iw: w.W * TEXTURE_SCALE, ih: w.size * TEXTURE_SCALE, sampling: 'bilinear', opacity: alpha * level,
                    fps: 20, visible: 1, contend: 0, yield: yld }, place));
                L = this.layers[t] = { ref, size: w.size, W: w.W, place, key: '', visible: true, yld, alpha, level };
                this._revealing();
            } else {
                if (L.place.x !== place.x || L.place.y !== place.y || L.place.w !== place.w || L.place.h !== place.h) {
                    cr.set(L.ref, place);
                    L.place = place;
                }
                if (L.yld !== yld) { cr.set(L.ref, { yield: yld }); L.yld = yld; }
                if (L.alpha !== alpha) { L.alpha = alpha; cr.set(L.ref, { opacity: this._opacity(L) }); }
                this._reveal(L, true);
            }
            if (sign) { cr.pixels(L.ref, sign.px); L.key = key; }
        });
    }

    /** The next limit's own layer, under the sign's: the sign keeps its place and picture when it comes and goes. */
    _applyNext(surface, next, w, yld) {
        const cr = this.cr, key = surface + 'Next', T = TARGETS[surface];
        let L = this.layers[key], place = null, left = false;
        if (next) {
            let g = geometry(w.size, false);
            if (w.x + g.dx + g.w > T.w) { left = true; g = geometry(w.size, true); }
            // no room above the sign (moved to the very top): not shown, rather than over the sign
            if (w.y + g.dy >= 0) place = { x: Math.max(0, w.x + g.dx), y: w.y + g.dy, w: g.w, h: g.d };
        }
        if (!place) {
            if (L) this._reveal(L, false);
            return;
        }
        const level = this._startLevel(L);
        if (L && (L.place.w !== place.w || L.place.h !== place.h)) {
            cr.drop(L.ref);
            delete this.layerStates[L.ref];
            delete this.layers[key];
            L = null;
        }
        if (!L) {
            const hud = surface === 'hud';
            const ref = cr.image(Object.assign({ target: surface, class: hud ? 'alert' : 'overlay', z: (hud ? 900 : 0) + 19, iw: place.w * TEXTURE_SCALE, ih: place.h * TEXTURE_SCALE, sampling: 'bilinear', opacity: level,
                fps: 20, visible: 1, contend: 0, yield: yld }, place));
            L = this.layers[key] = { ref, place, key: '', visible: true, yld, level };
            this._revealing();
        } else {
            if (L.place.x !== place.x || L.place.y !== place.y) { cr.set(L.ref, place); L.place = place; }
            if (L.yld !== yld) { cr.set(L.ref, { yield: yld }); L.yld = yld; }
            this._reveal(L, true);
        }
        const picture = [next.limit, next.text, w.size, left].join(':');
        if (L.key !== picture) { cr.pixels(L.ref, nextFrame(next, w.size, left).px); L.key = picture; }
    }

    /** The no-overtaking sign's own layer: on the HUD centred under the speed sign (above it where there
     * is no room below), on the cluster level with it, on its right (on its left at the panel's right edge). */
    _applyPass(surface, on, ended, w, yld, hasNext) {
        const cr = this.cr, key = surface + 'Pass', T = TARGETS[surface], hud = surface === 'hud';
        let L = this.layers[key], place = null;
        if (on) {
            const d = passSize(w.size), gap = Math.max(2, Math.round(w.size * 0.05));
            const middle = Math.round((w.size - d) / 2);
            if (hud) {
                const below = w.y + w.size + gap, above = w.y - gap - d;
                const y = below + d <= T.h ? below : !hasNext && above >= 0 ? above : -1;
                if (y >= 0) place = { x: w.x + middle, y, w: d, h: d };
            } else {
                const right = w.x + w.W + gap, left = w.x - gap - d;
                const x = right + d <= T.w ? right : left;
                if (x >= 0) place = { x, y: w.y + middle, w: d, h: d };
            }
        }
        if (!place) {
            if (L) this._reveal(L, false);
            return;
        }
        const level = this._startLevel(L);
        if (L && L.place.w !== place.w) {
            cr.drop(L.ref);
            delete this.layerStates[L.ref];
            delete this.layers[key];
            L = null;
        }
        if (!L) {
            const ref = cr.image(Object.assign({ target: surface, class: hud ? 'alert' : 'overlay', z: (hud ? 900 : 0) + 18, iw: place.w * TEXTURE_SCALE, ih: place.h * TEXTURE_SCALE, sampling: 'bilinear', opacity: level,
                fps: 20, visible: 1, contend: 0, yield: yld }, place));
            L = this.layers[key] = { ref, place, visible: true, yld, level, key: '' };
            this._revealing();
        }
        const picture = ended === undefined ? 'plain' : 'end ' + ended;
        if (L.key !== picture) { cr.pixels(L.ref, passFrame(place.w, ended).px); L.key = picture; }
        if (L.place.x !== place.x || L.place.y !== place.y) { cr.set(L.ref, place); L.place = place; }
        if (L.yld !== yld) { cr.set(L.ref, { yield: yld }); L.yld = yld; }
        this._reveal(L, true);
    }

    _animateEnd() {
        if (this.endTimer) return;
        this.endTimer = setTimeout(() => { this.endTimer = null; this._apply(Date.now()); }, END_STEP_MS);
        if (this.endTimer.unref) this.endTimer.unref();
    }

    /** A new layer comes in from nothing; one that takes a visible one's place (another size, the camera's label) is there at once. */
    _startLevel(L) { return !this.showMs || L && L.visible ? 1 : 0; }

    /** Bring a layer in or out over showMs; hidden for good only when it is out. */
    _reveal(L, on) {
        if (on === L.visible) return;
        L.visible = on;
        if (!this.showMs) { this.cr.set(L.ref, { visible: on ? 1 : 0 }); return; }
        if (on && !L.level) this.cr.set(L.ref, { visible: 1 });
        this._revealing();
    }

    _revealing() {
        if (this.showTimer !== null || !this.showMs) return;
        let last = Date.now();
        this.showTimer = setInterval(() => {
            const now = Date.now(), move = (now - last) / this.showMs;
            let busy = false;
            last = now;
            for (const key of Object.keys(this.layers)) {
                const L = this.layers[key], goal = L.visible ? 1 : 0;
                if (L.level === undefined || L.level === goal) continue;
                L.level = goal ? Math.min(1, L.level + move) : Math.max(0, L.level - move);
                this.cr.set(L.ref, L.level ? { opacity: this._opacity(L) } : { visible: 0 });
                busy = busy || L.level !== goal;
            }
            if (!busy) { clearInterval(this.showTimer); this.showTimer = null; }
        }, 40);
    }

    /** A layer's opacity: its own share of a priority sign's blend, times how far it has come in. */
    _opacity(L) {
        const u = L.level === undefined ? 1 : L.level;
        return Math.round((L.alpha === undefined ? 1 : L.alpha) * u * u * (3 - 2 * u) * 1000) / 1000;
    }

    _applyJunction(surface, blend, yld) {
        const cr = this.cr, item = this.junction;
        const key = surface + 'Junction';
        let layer = this.layers[key];
        if (!blend && !layer) return false;
        const { x, y, size } = this._where(surface, '');
        const frameKey = blend ? [item.kind, item.metres, !!item.demo, size, x].join(':') : '';
        let frame = frameKey && (layer && layer.frameKey === frameKey ? layer.frame : junctionFrame(item, size, surface === 'panel'));
        if (frame && frame.offset > x) frame = junctionFrame(item, size, false);
        if (frame && !frame.offset && x + frame.w > TARGETS[surface].w) frame = junctionFrame(item, size, true);
        const origin = frame && Math.max(0, Math.min(TARGETS[surface].w - frame.w, x - frame.offset));
        const place = frame && { x: origin, y, w: frame.w, h: size };
        if (layer && (!place || layer.frame.w !== frame.w || layer.size !== size)) {
            cr.drop(layer.ref);
            delete this.layerStates[layer.ref];
            delete this.layers[key];
            layer = null;
        }
        if (!place) return false;
        if (!layer) {
            // on the HUD the top class, over a theme's own HUD; on the cluster the overlays, as before
            const ref = cr.image(Object.assign({ target: surface, class: surface === 'hud' ? 'alert' : 'overlay', z: (surface === 'hud' ? 900 : 0) + 21, iw: frame.w * TEXTURE_SCALE, ih: size * TEXTURE_SCALE, sampling: 'bilinear', opacity: blend,
                fps: 20, visible: 1, contend: 0, yield: yld }, place));
            layer = this.layers[key] = { ref, size, place, yld };
        } else if (layer.place.x !== place.x || layer.place.y !== place.y || layer.place.w !== place.w ||
            layer.place.h !== place.h || layer.yld !== yld) {
            cr.set(layer.ref, Object.assign({ yield: yld }, place));
            layer.place = place;
            layer.yld = yld;
        }
        if (layer.blend !== undefined && layer.blend !== blend) cr.set(layer.ref, { opacity: blend });
        if (layer.frameKey !== frameKey) cr.pixels(layer.ref, frame.px);
        Object.assign(layer, { frame, frameKey, blend });
        return true;
    }

    diag() {
        const cr = this.cr, L = this.layers;
        const st = (t) => (L[t] ? (L[t].visible ? this.layerStates[L[t].ref] || 'sent' : 'hidden') : 'none');
        return {
            connected: !!(cr && cr.ready), unsupported: cr ? cr.unsupported : '', targetsOffered: cr ? cr.targets : '',
            hud: st('hud'), cluster: st('panel'), panelAvailable: this.panelAvailable,
            targets: this.targets, refused: this.refused,
        };
    }
}

module.exports = { Outputs, TARGETS };
