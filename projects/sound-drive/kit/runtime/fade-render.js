'use strict';

/**
 * fade-render.js - a cluster-render client whose image layers fade in with their first picture and fade out when
 * dropped or closed. The app uses it as the plain client:
 *
 *   const FadingRender = withFade(ClusterRender);
 *   const client = new FadingRender('my_app');      client.pulse(ref)  dims the layer twice, to draw the eye
 *                                                   client.veil(on)    all of the panel out, and back (veil.js)
 */
const { withVeil } = require('./veil');

const FADE_MS = 280, STEP_MS = 40, PULSE_MS = 1600;

const CLOCK = { now: () => Date.now(), every: (fn, ms) => setInterval(fn, ms), clear: id => clearInterval(id) };

function withFade(Client, clock = CLOCK) {
    return class FadingRender extends withVeil(Client, clock === CLOCK ? undefined : clock) {
        constructor(...args) {
            super(...args);
            this._fades = new Map();        // ref -> { level, goal, pulseAt, gone }
            this._fadeTimer = null;
            this._leaving = false;
        }

        image(options) {
            const ref = super.image(Object.assign({}, options, { opacity: 0, fps: Math.max(20, options.fps || 0) }));
            if (ref) this._fades.set(ref, { level: 0, goal: 0, pulseAt: null, gone: false });
            return ref;
        }

        pixels(ref, ...rest) {
            const sent = super.pixels(ref, ...rest), fade = this._fades.get(ref);
            if (sent && fade && !fade.gone && !fade.goal) { fade.goal = 1; this._run(); }
            return sent;
        }

        pulse(ref) {
            const fade = this._fades.get(ref);
            if (fade && !fade.gone) { fade.pulseAt = clock.now(); this._run(); }
        }

        drop(ref) {
            const fade = this._fades.get(ref);
            if (!fade || !fade.level || this.veiled(ref)) { this._fades.delete(ref); super.drop(ref); return; }
            fade.goal = 0; fade.gone = true; fade.pulseAt = null;
            this._run();
        }

        close() {
            this._leaving = true;
            for (const ref of Array.from(this._fades.keys())) this.drop(ref);
            if (!this._fades.size) this._end();
        }

        _end() {
            if (this._fadeTimer !== null) clock.clear(this._fadeTimer);
            this._fadeTimer = null;
            this._fades.clear();
            super.close();
        }

        _run() {
            if (this._fadeTimer !== null) return;
            this._fadeAt = clock.now();
            this._fadeTimer = clock.every(() => this._step(), STEP_MS);
        }

        _step() {
            const now = clock.now(), move = Math.max(0, now - this._fadeAt) / FADE_MS;
            this._fadeAt = now;
            let busy = false;
            for (const [ref, fade] of Array.from(this._fades)) {
                const before = fade.level;
                fade.level = fade.goal > before ? Math.min(fade.goal, before + move) : Math.max(fade.goal, before - move);
                let shown = fade.level * fade.level * (3 - 2 * fade.level);
                const pulsing = fade.pulseAt !== null;
                if (pulsing) {
                    const t = (now - fade.pulseAt) / PULSE_MS;
                    if (t >= 1) fade.pulseAt = null;
                    else shown *= 0.65 + 0.35 * Math.cos(4 * Math.PI * t);
                }
                if (fade.level !== before || pulsing) super.set(ref, { opacity: Math.round(shown * 100) / 100 });
                if (fade.gone && !fade.level) { this._fades.delete(ref); super.drop(ref); }
                busy = busy || fade.level !== fade.goal || fade.pulseAt !== null;
            }
            if (this._leaving && !this._fades.size) { this._end(); return; }
            if (!busy) { clock.clear(this._fadeTimer); this._fadeTimer = null; }
        }
    };
}

module.exports = { withFade, FADE_MS, STEP_MS, PULSE_MS };
