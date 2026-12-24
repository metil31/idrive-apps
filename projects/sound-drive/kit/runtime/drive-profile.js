'use strict';

/**
 * Display layouts that follow the driving mode: XtraBoost (kept under the name 'sport'), and Comfort for every other
 * mode (Sport, Sport+, Comfort, Eco Pro, Adaptive, Hybrid, Electric). The XtraBoost layout keeps the app's own settings keys, so a car updated from an older version
 * keeps its layout as XtraBoost's. Comfort is "same" (Sport's layout), "own" (its values in comfortSetup, over Sport's)
 * or "hide" (the app's display switches read as off).
 *
 *   const profiles = driveProfiles(ctx, { keys: ['x', 'y', 'size', 'hud'], enables: ['hud'] });
 * options.groups: listeners also hear of a change within Comfort's modes, for live.group().
 * options.off gives a switch's value while hidden where false isn't it, e.g. { show: 'off' }.
 *
 * options.cluster: the keys of what the instrument cluster shows ('all' for an app that draws only there). After a change
 * of mode the cluster may wait (switchDelay, ms) while BMW's own display settles: until then these keys keep the layout
 * before it, or read as off (switchHide). The HUD's keys follow at once.
 * options.output: { show, enabled } for one choice of 'hud', 'cluster' or 'both' that covers the two.
 *
 *   profiles.live   settings for what is drawn: the mode being driven, or the one being edited while the menu is open
 *   profiles.menu   settings for the menu: the layout chosen with "Settings for"
 *   profiles.wire(ctx, screens)   the menu rows DM_EDIT, DM_COMFORT, DM_DELAY, DM_UNTIL and DM_STATUS on those screens
 *
 * Both views keep get / set / item / onChange, so code written for ctx.settings takes them unchanged. A change of
 * driving mode, or of the layout being edited, reaches onChange listeners as the key "_profile".
 */

const FES = 'de.bmw.infotainment.drivingexcitement.FES';
const FIELD = 'statusFESVehicleDynamicSwitchHMI';
const MODES = ['same', 'own', 'hide'];
const CLOSE_MS = 1500, AUTO = -1, DELAYS = [AUTO, 0, 500, 1000, 1500, 2000, 3000];
// When BMW's cluster has its new layout after the mode, filmed in an X3 30e on 2026-12-23 and 24: 0.7 to 0.95 s into
// XtraBoost, 0.8 to 1.2 s out of it, another time at each press. No fixed wait meets that, so to start with the items
// are away from before the earliest change until after the latest one ('fade'); the others use the middle.
const INTO_BOOST_MS = 800, OUT_OF_BOOST_MS = 950;
const { HIDE_AT_MS, SHOW_AT_MS } = require('./veil');
const UNTIL = ['fade', 'stay', 'hide'];
const instances = new WeakMap();

/** 'sport' (the XtraBoost layout), 'comfort' or null (not a driving mode). Wire numbers as Redline reads them:
 * 28 and 23 (PHEV_SPORT_PLUS) XtraBoost; 1-3 Sport, 15 / 16 plug-in hybrid Sport and every calmer mode (Comfort, Eco Pro, Adaptive,
 * Hybrid, Electric, battery control) use Comfort's layout. */
function driveModeOf(raw) {
    if (raw === undefined || raw === null) return null;
    if (typeof raw === 'object') return driveModeOf(raw.actualValueModeDrivingExperience);
    const n = Number(raw);
    if (!isNaN(n) && String(raw).trim() !== '') {
        if (n === 28 || n === 23) return 'sport';
        return (n >= 1 && n <= 10) || (n >= 15 && n <= 22) ? 'comfort' : null;
    }
    const s = String(raw).toUpperCase();
    // a plug-in hybrid's XtraBoost arrives as PHEV_SPORT_PLUS (seen on an X3 30e, 2026-12-13)
    if (/BOOST|PHEV_SPORT_PLUS/.test(s)) return 'sport';
    return /SPORT|COMFORT|ECO|ADAPTIV|HYBRID|ELECTRIC|BATTERY|TRAFFIC/.test(s) ? 'comfort' : null;
}

/** The kind of mode, for what is chosen for each: 'boost', 'sport', 'electric', 'comfort' (all the others) or null. */
function driveGroupOf(raw) {
    const mode = driveModeOf(raw), value = raw && typeof raw === 'object' ? raw.actualValueModeDrivingExperience : raw;
    if (mode !== 'comfort') return mode && 'boost';
    const n = Number(value), s = String(value).toUpperCase();
    if (n >= 1 && n <= 3 || n === 15 || n === 16 || /SPORT/.test(s)) return 'sport';
    return n === 20 || n === 21 || /ELECTRIC/.test(s) ? 'electric' : 'comfort';
}

function driveProfiles(ctx, options) {
    const base = ctx.settings;
    if (instances.has(base)) return instances.get(base);
    const keys = new Set(options.keys || []);
    const enables = new Set(options.enables || []);
    const clusterAll = options.cluster === 'all', cluster = new Set(clusterAll ? keys : options.cluster || []), output = options.output;
    const off = options.off || {};      // what a switch reads while Comfort is hidden, when not false (e.g. { show: 'off' })
    const listeners = [];
    let drive = null, driven = null, raw = null, editing = null, menuOpen = false, sub = null, retry = null, stopped = false;
    let lag = null;             // the cluster still waits: { from, group, hide, timer }, the layout it had

    const comfortMode = () => MODES.includes(base.get('comfortMode')) ? base.get('comfortMode') : 'same';
    function store() {
        try {
            const v = JSON.parse(base.get('comfortSetup') || '{}');
            return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
        } catch (e) { return {}; }
    }
    function changed() { listeners.forEach(fn => { try { fn('_profile'); } catch (e) { if (ctx.log) ctx.log.error(e); } }); }
    base.onChange(key => {
        if (key === 'comfortMode' || key === 'comfortSetup') changed();
        else if (key === 'driveProfileEdit') changed();
        else listeners.forEach(fn => { try { fn(key); } catch (e) { if (ctx.log) ctx.log.error(e); } });
    });

    const activeDrive = () => drive || 'sport';
    const edited = () => editing || base.get('driveProfileEdit') || activeDrive();
    const liveProfile = () => menuOpen ? edited() : activeDrive();

    /** A setting in the layout of 'sport' or 'comfort'. */
    function read(key, profile, forMenu) {
        if (!keys.has(key) || profile !== 'comfort') return base.get(key);
        const mode = comfortMode();
        if (mode === 'hide' && !forMenu && enables.has(key)) return offOf(key);
        if (mode === 'same') return base.get(key);
        const s = store();
        return Object.prototype.hasOwnProperty.call(s, key) ? s[key] : base.get(key);
    }
    const offOf = key => Object.prototype.hasOwnProperty.call(off, key) ? off[key] : false;

    /** Which displays a layout uses, where one setting chooses both. */
    function outputsOf(profile) {
        const on = !output.enabled || read(output.enabled, profile) === true, show = read(output.show, profile);
        return { hud: on && (show === 'hud' || show === 'both'), cluster: on && (show === 'cluster' || show === 'both') };
    }

    /** A setting while the cluster waits. */
    function waiting(key) {
        if (output && (key === output.show || key === output.enabled)) {
            const { hud } = outputsOf(activeDrive()), panel = !lag.hide && outputsOf(lag.from).cluster;
            if (key === output.enabled) return hud || panel;
            return hud && panel ? 'both' : hud ? 'hud' : panel ? 'cluster' : 'none';
        }
        if (!cluster.has(key)) return read(key, activeDrive());
        return lag.hide && enables.has(key) ? offOf(key) : read(key, lag.from);
    }

    function endWait() {
        if (lag) { clearTimeout(lag.timer); clearTimeout(lag.fading); }
        lag = null;
    }

    /** Is anything on the cluster elsewhere, or other, in the second layout? */
    function moves(from, to) {
        return [...cluster].some(key => read(key, from) !== read(key, to)) || !!output && outputsOf(from).cluster !== outputsOf(to).cluster;
    }

    /** The mode changed: the cluster keeps what it had, or shows nothing, until BMW's own display has settled. */
    function wait(from, group) {
        const before = lag ? lag.from : from, was = lag ? lag.group : group;
        const until = options.veil ? base.get('switchUntil') : base.get('switchHide') === true ? 'hide' : 'stay', hide = until === 'hide';
        const fade = until === 'fade' && moves(before, drive), chosen = base.get('switchDelay');
        const ms = chosen !== AUTO ? chosen : fade ? SHOW_AT_MS : drive === 'sport' ? INTO_BOOST_MS : OUT_OF_BOOST_MS;
        endWait();
        if (stopped || !from || !cluster.size && !output || !(ms > 0) || comfortMode() === 'same' || before === drive && !hide) return;
        lag = { from: before, group: was, hide, timer: setTimeout(() => { lag = null; changed(); }, ms) };
        if (lag.timer.unref) lag.timer.unref();
        if (!fade) return;
        const own = lag;
        own.fading = setTimeout(() => { own.veil = true; changed(); }, Math.min(HIDE_AT_MS, ms / 3));
        if (own.fading.unref) own.fading.unref();
    }

    function view(profileOf, forMenu) {
        const comfort = () => profileOf() === 'comfort';
        const waits = () => !forMenu && !menuOpen && !!lag;
        const shown = () => waits() && clusterAll ? lag.from : profileOf();
        return {
            get(key) {
                return waits() && keys.has(key) ? waiting(key) : read(key, profileOf(), forMenu);
            },
            set(key, value) {
                if (!keys.has(key) || !comfort()) return base.set(key, value);
                const s = store();
                if (comfortMode() !== 'own') {
                    // editing Comfort while it follows Sport (or is hidden) gives it a layout of its own, Sport's copied
                    for (const k of keys) if (!Object.prototype.hasOwnProperty.call(s, k)) s[k] = base.get(k);
                }
                s[key] = value;
                base.set('comfortSetup', JSON.stringify(s));
                if (comfortMode() !== 'own') base.set('comfortMode', 'own');
            },
            item: key => base.item ? base.item(key) : undefined,
            onChange: fn => { listeners.push(fn); },
            profile: profileOf,
            boost: () => drive !== null && shown() === 'sport',         // not before the car has said it
            // the kind of mode shown: while the menu edits a layout, that layout's
            group: () => drive === null ? null : waits() && clusterAll ? lag.group : profileOf() === 'sport' ? 'boost' : driven && driven !== 'boost' ? driven : 'comfort',
            // the cluster's items are to be out for a moment (veil.js)
            veiled: () => waits() && lag.veil === true,
            hidden: () => comfort() && comfortMode() === 'hide',
        };
    }

    const live = view(liveProfile, false);
    const menu = view(edited, true);

    function receive(value) {
        const m = driveModeOf(value);
        raw = value && typeof value === 'object' ? value.actualValueModeDrivingExperience : value;
        // a value that isn't a mode (as the car switches off) keeps the last one
        if (!m) return;
        const group = driveGroupOf(value), fresh = m !== drive || options.groups && group !== driven;
        const from = drive, was = driven;
        drive = m;
        driven = group;
        if (from !== m) wait(from, was);
        if (fresh) changed();
    }
    async function attach() {
        if (stopped || !ctx.signals || !ctx.signals.watch) return;
        try {
            sub = await ctx.signals.watch(FES, '1', { [FIELD]: receive }, ctx.log);
            if (stopped) { if (sub && sub.shutdown) sub.shutdown(); return; }
            const proxy = sub && sub.proxy;
            if (proxy && proxy.getValue) Promise.resolve(proxy.getValue(FIELD, 2000)).then(v => { if (v != null) receive(v); }).catch(() => {});
            if (!proxy && sub && sub.error && !/no SOME\/IP config|native module not available/i.test(String(sub.error))) throw new Error(sub.error);
        } catch (e) {
            if (stopped) return;
            if (ctx.log) ctx.log.warn('driving mode: ' + e);
            retry = setTimeout(attach, 10000);
            if (retry.unref) retry.unref();
        }
    }
    if (options.watch !== false) attach();
    if (ctx.app && ctx.app.on) ctx.app.on('shutdown', () => {
        stopped = true;
        endWait();
        clearTimeout(retry);
        if (sub && sub.shutdown) Promise.resolve(sub.shutdown()).catch(() => {});
    });

    /** The menu rows on these screens: which layout to edit, what Comfort does, the mode now driven. */
    function wire(menuCtx, screens) {
        const { ui } = menuCtx;
        const t = menuCtx.t || ((en) => en);
        const pages = screens || ['MAIN'];
        const open = new Set();
        ui.onClick('DM_EDIT', ({ row }) => {
            if (row === 0 || row === 1) { editing = row === 1 ? 'comfort' : 'sport'; base.set('driveProfileEdit', editing); }
        });
        ui.onClick('DM_COMFORT', ({ row }) => {
            if (MODES[row]) {
                if (MODES[row] === 'own' && !Object.keys(store()).length) {
                    const s = {};
                    for (const k of keys) s[k] = base.get(k);
                    base.set('comfortSetup', JSON.stringify(s));
                }
                base.set('comfortMode', MODES[row]);
            }
        });
        ui.onClick('DM_DELAY', ({ row }) => { if (DELAYS[row] !== undefined) base.set('switchDelay', DELAYS[row]); });
        ui.onClick('DM_UNTIL', ({ row }) => {
            if (options.veil) { if (UNTIL[row]) base.set('switchUntil', UNTIL[row]); } else if (row === 0 || row === 1) base.set('switchHide', row === 1);
        });
        // moving between the app's pages closes one and opens the next: the menu counts as closed only after a moment,
        // so the layout being edited (and the display showing it) stays through the change of page
        let closing = null;
        ui.onVisible((screen, visible) => {
            if (!pages.includes(screen)) return;
            if (visible) open.add(screen); else open.delete(screen);
            if (open.size > 0) {
                clearTimeout(closing);
                closing = null;
                if (!menuOpen) {
                    menuOpen = true;
                    editing = activeDrive();
                    base.set('driveProfileEdit', editing);
                    changed();
                }
            } else if (menuOpen && !closing) {
                closing = setTimeout(() => { closing = null; menuOpen = false; changed(); }, CLOSE_MS);
                if (closing.unref) closing.unref();
            }
        });
        let last = {};
        function render(force) {
            if (force) last = {};
            const write = (id, value, fn) => { if (last[id] !== value) { last[id] = value; fn(value); } };
            const e = edited() === 'comfort' ? 1 : 0;
            write('DM_EDIT', e, v => ui.selected('DM_EDIT', v));
            write('DM_COMFORT', MODES.indexOf(comfortMode()), v => ui.selected('DM_COMFORT', v));
            write('DM_DELAY', Math.max(0, DELAYS.indexOf(base.get('switchDelay'))), v => ui.selected('DM_DELAY', v));
            write('DM_UNTIL', options.veil ? Math.max(0, UNTIL.indexOf(base.get('switchUntil'))) : base.get('switchHide') === true ? 1 : 0, v => ui.selected('DM_UNTIL', v));
            const name = drive === 'comfort' ? t('Comfort', 'Comfort') : drive === 'sport' ? 'XtraBoost' : t('not read yet (XtraBoost)', 'necitit inca (XtraBoost)');
            // the car's own value next to it, so a mode read as the wrong layout can be seen and mapped
            let status = t('Driving mode: ', 'Mod de condus: ') + name + (raw !== null && raw !== undefined && drive ? ' (' + raw + ')' : '');
            if (comfortMode() === 'hide') status += t(' | Hidden in Comfort', ' | Ascuns in Comfort');
            else if (comfortMode() === 'same') status += ' | Comfort = XtraBoost';
            write('DM_STATUS', status, v => ui.text('DM_STATUS', v));
        }
        return { render };
    }

    const api = { live, menu, wire, drive: () => drive, raw: () => raw, receive, driveModeOf };
    instances.set(base, api);
    return api;
}

module.exports = { driveProfiles, driveModeOf, driveGroupOf, CLOSE_MS };
