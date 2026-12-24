'use strict';

/**
 * veil.js - a cluster-render client whose layers on the instrument panel can all be put out and brought back together,
 * whatever each one's own opacity: while BMW's display changes its layout after a change of driving mode, the app's
 * items are away, and they come back in their new place, rising the last few pixels.
 *
 *   const Client = withVeil(ClusterRender);      client.veil(true) ... client.veil(false)
 *
 * What the app does meanwhile (moves, new pictures, new or dropped layers) is taken as usual.
 */
const OUT_MS = 240, IN_MS = 340, STEP_MS = 40, RISE = 14;
const HIDE_AT_MS = 250, SHOW_AT_MS = 1200;       // after the change of mode; see drive-profile.js

function withVeil(Client, clock = { now: () => { const [s, ns] = process.hrtime(); return s * 1000 + ns / 1e6; },
    every: (fn, ms) => setInterval(fn, ms), clear: id => clearInterval(id) }) {
    return class VeilRender extends Client {
        constructor(...args) {
            super(...args);
            this._under = new Map();        // ref -> { opacity, y } as the app wants them
            this._veil = { level: 1, goal: 1, timer: null, at: 0 };
        }

        /** What a layer gets for what the app asked. */
        _seen(fields) {
            const { level, goal } = this._veil, out = Object.assign({}, fields);
            if (out.opacity !== undefined) out.opacity = Math.round(1000 * out.opacity * level * level * (3 - 2 * level)) / 1000;
            if (out.y !== undefined && goal) out.y += Math.round(RISE * (1 - level) * (1 - level));
            return out;
        }

        image(options) {
            if (options.target !== 'panel') return super.image(options);
            const own = { opacity: options.opacity === undefined ? 1 : options.opacity, y: options.y };
            const ref = super.image(this._veil.level === 1 ? options : this._seen(Object.assign({}, options, { opacity: own.opacity })));
            if (ref) this._under.set(ref, own);
            return ref;
        }

        set(ref, fields) {
            const own = this._under.get(ref);
            if (own) for (const key of ['opacity', 'y']) if (fields[key] !== undefined) own[key] = fields[key];
            return super.set(ref, own && this._veil.level < 1 ? this._seen(fields) : fields);
        }

        drop(ref) {
            this._under.delete(ref);
            return super.drop(ref);
        }

        /** Is this layer out because of the veil? */
        veiled(ref) { return this._under.has(ref) && this._veil.level === 0; }

        veil(on) {
            const veil = this._veil, goal = on ? 0 : 1;
            if (veil.goal === goal) return;
            veil.goal = goal;
            veil.at = clock.now();
            if (veil.timer === null) veil.timer = clock.every(() => this._lift(), STEP_MS);
        }

        _lift() {
            const veil = this._veil, now = clock.now(), move = Math.max(0, now - veil.at) / (veil.goal ? IN_MS : OUT_MS);
            veil.at = now;
            veil.level = veil.goal ? Math.min(1, veil.level + move) : Math.max(0, veil.level - move);
            for (const [ref, own] of this._under) super.set(ref, this._seen(own.y === undefined ? { opacity: own.opacity } : own));
            if (veil.level === veil.goal) { clock.clear(veil.timer); veil.timer = null; }
        }

        close() {
            if (this._veil.timer !== null) clock.clear(this._veil.timer);
            this._veil.timer = null;
            return super.close();
        }
    };
}

module.exports = { withVeil, OUT_MS, IN_MS, STEP_MS, RISE, HIDE_AT_MS, SHOW_AT_MS };
