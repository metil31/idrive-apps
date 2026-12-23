'use strict';

const mgu = require('./kit/mgu');
const { conditionOf } = require('./kit/car');
const { Canvas } = require('./kit/canvas');
const { displayPreview } = require('./kit/display-preview');
const { menuLanguage } = require('./kit/menu-language');
const { watchRetry } = require('./kit/watch-retry');
const { driveProfiles } = require('./kit/drive-profile');
const { withFade } = require('./kit/fade-render');
const ClusterRender = withFade(require('./cluster_render_client').ClusterRender);
const { plan, draw } = require('./badge');
const { drawOverlay, wearHat, overlayPadding, hatFor, downsample } = require('./badge-overlay');
const { buildUp } = require('./build-up');
const { Decor, topEdge, pack, LIGHTS } = require('./decor');
const { shineFrame, SHINE_MS, STRIPES_MS } = require('./shine');
const { snowCap } = require('./snow-cap');
const { indicator, CYCLE_MS } = require('./kit/indicators');
const { BlinkClock, beatWatches } = require('./kit/blink-clock');
const { GLOWS, glowColor, drawGlow, glowOnTheWay, LEAVE_MS, IGNITE_MS, breath, streakBox, drawStreaks, paceOf, runsAt, RUN_MS } = require('./boost');

const PANEL = { w: 1920, h: 720, x: 960, y: 83 };
const SIZES = [14, 18, 22, 26, 30, 34, 38, 44, 50, 56];
const CONDITION = 'de.bmw.infrastructure.VehicleCondition';
const DIRECTIONS = [['LEFT', 'x', -10], ['RIGHT', 'x', 10], ['UP', 'y', -10], ['DOWN', 'y', 10]];
const DEFAULT_SIZE = 4;
const TONE_KEYS = ['light', 'medium', 'dark', 'shadowline'];
const BOOST_KEYS = ['same', 'shadowline'];
const STREAK_KEYS = ['off', 'entry', 'always'];
const GLOW_STEP_MS = 100, STREAK_STEP_MS = 50, KEPT_PICTURES = 4;
const SHINE_STEP_MS = 40, SHINE_AFTER_MS = 500, DECOR_STEP_MS = 100;
// now and then: a light through the stripes, and the hat's tail swinging out
const STRIPES_EVERY_MS = 240000, SWAY_EVERY_MS = [8000, 14000], SWAY_MS = 2600, SWAY_STEP = 0.04, QUIET_STEP_MS = 1000;
// the hat's tail in the wind: when it starts, how fast it follows and how often it moves
const BREEZE = 0.05, WIND_KMH = 120, GUST_MS = 1200, FLUTTER_MS = 160;
const PREVIEW_PACE = 0.6;       // the streaks' in the preview and until the speed is known
const SIGNAL_MS = 8000;
const SPEED = 'de.bmw.infotainment.vehicle.Vehicle2', KMH = 0.015625;
// what each driving mode keeps of its own: Sport's values are the settings themselves, Comfort's are its own
const PROFILE = { keys: ['enabled', 'logo', 'x', 'y', 'size'], enables: ['enabled'], cluster: 'all', groups: true };
// how strong the effects are: the glow, the streaks, the number of flakes
const STRENGTHS = { low: { glow: 0.55, streaks: 0.5, flakes: 18 }, normal: { glow: 1, streaks: 1, flakes: 32 }, high: { glow: 1.5, streaks: 1.4, flakes: 46 } };
const STRENGTH_KEYS = Object.keys(STRENGTHS), GLOW_KEYS = ['off'].concat(GLOWS);
// the glow outside XtraBoost, a choice for each kind of driving mode
const GLOW_ROWS = [['CL_GLOW_SPORT', 'glowSport'], ['CL_GLOW_COMFORT', 'glowComfort'], ['CL_GLOW_ELECTRIC', 'glowElectric']];
const GROUP_GLOW = { sport: 'glowSport', comfort: 'glowComfort', electric: 'glowElectric' };
const DECOR_KEYS = ['christmasHat', 'snow', 'lights'];
const SHOW_STEP_MS = 100, BUILD_STEP_MS = 50;

function sizeStep(value) {
    return Number.isInteger(value) && SIZES[value] ? value : DEFAULT_SIZE;
}

function placement(settings, art) {
    const h = SIZES[sizeStep(settings.get('size'))];
    const w = Math.round(art.width * h / art.height);
    const x = Math.max(0, Math.min(PANEL.w - w, Math.round(PANEL.x + (Number(settings.get('x')) || 0) - w / 2)));
    const y = Math.max(0, Math.min(PANEL.h - h, Math.round(PANEL.y + (Number(settings.get('y')) || 0) - h / 2)));
    return { x, y, w, h };
}

function toneOf(settings) {
    const tone = settings.get('silver');
    return TONE_KEYS.includes(tone) ? tone : 'medium';
}

const boostLook = settings => BOOST_KEYS.includes(settings.get('boostLook')) ? settings.get('boostLook') : 'same';
const streaksOf = settings => STREAK_KEYS.includes(settings.get('boostStreaks')) ? settings.get('boostStreaks') : 'entry';

/** The tone shown: XtraBoost may have its own. */
function shownTone(settings, boost) {
    const look = boost ? boostLook(settings) : 'same';
    return look === 'same' ? toneOf(settings) : look;
}

const lightsOf = settings => LIGHTS.includes(settings.get('lightsColor')) ? settings.get('lightsColor') : LIGHTS[0];

/** The hat, the snow and the lights each have a choice, and one switch for all of them. */
const decorOf = (settings, key) => settings.get('decor') !== false && settings.get(key) === true;
const strengthOf = settings => STRENGTHS[settings.get('strength')] ? settings.get('strength') : 'normal';

/** The glow's colour in this kind of driving mode, or 'off'. */
function glowOf(settings, group) {
    if (group === 'boost') return settings.get('boostGlow') === false ? 'off' : GLOWS.includes(settings.get('glowColor')) ? settings.get('glowColor') : GLOWS[0];
    const look = settings.get(GROUP_GLOW[group]);
    return GLOWS.includes(look) ? look : 'off';
}

/** The full preview, step by step: { ms, group, speed: [from, to], signal }. The car stands still all along. */
function showSteps(settings) {
    const steps = [{ ms: 4000, group: null, speed: [0, 0] }, { ms: 9000, group: 'boost', speed: [15, 130] }, { ms: 4000, group: null, speed: [130, 0] }];
    if (decorOf(settings, 'lights')) steps.push({ ms: 2400, group: null, speed: [0, 0], signal: 'left' }, { ms: 2400, group: null, speed: [0, 0], signal: 'right' });
    for (const group of Object.keys(GROUP_GLOW)) if (glowOf(settings, group) !== 'off') steps.push({ ms: 3600, group, speed: [50, 50] }, { ms: 1200, group: null, speed: [50, 50] });
    return steps;
}

function catalog(spec) {
    return spec.screens[0].items.filter(item => item[1].startsWith('CL_MODEL'));
}

function selectedLogo(settings, models) {
    const value = settings.get('logo');
    if (models.has(value)) return value;
    const base = typeof value === 'string' ? value.replace(/ (?:Competition|CSL?|GTS|CRT|50e|Label(?: Red)?)$/, '') : '';
    return models.has(base) ? base : 'M';
}

function background(ctx) {
    const { app, signals, log, spec } = ctx;
    const settings = driveProfiles(ctx, PROFILE).live;
    const models = new Set([].concat(...catalog(spec).map(item => item[3].slice(1))));
    let ready = false, client, layer, art, master, overlay, badge, hatImage, lastLook, stopped = false;
    let decor = null, shine = null, shineDue = true, wasBoost = false, wasDemo = false;
    let quiet = null, swinging = null, tail = 0, wind = 0, stripesAt = 0, swayAt = 0, ignited = false;
    let speedWatch = null, kmh = null;
    const signal = { direction: 'off', at: 0 }, beat = new BlinkClock();
    let glow = null, streaks = null, streaksUntil = 0;
    let arrival = null, arrived = false;        // the badge puts itself together once each time the car is switched on
    let show = null;                    // the full preview: { steps, index, from, timer, ignited }
    const pictures = new Map();         // look and height -> { overlay, badge, hatImage }: a change of mode redraws nothing twice
    const demo = displayPreview(signals, log, () => ready && !stopped, refresh);

    /** What the display goes by: the car, or the full preview's step. */
    const step = () => show && show.steps[show.index];
    const group = () => show ? step().group : settings.group();
    const boosting = () => show ? step().group === 'boost' : settings.boost();
    const reach = () => Math.min(1, (Date.now() - show.from) / step().ms);
    const speedNow = () => show ? step().speed[0] + (step().speed[1] - step().speed[0]) * reach() : kmh;

    function stopShow() {
        if (!show) return;
        clearInterval(show.timer);
        ignited = show.ignited;
        show = null;
    }

    /** Runs with the preview's own rules: only while the car stands still, and stops by itself. */
    function startShow() {
        show = { steps: showSteps(settings), index: 0, from: Date.now(), ignited };
        ignited = arrived = false;
        if (layer) {
            dropDecor();
            dropBoost();
            stopSway();
            stopShine();
            shineDue = true;
            arrive();
        }
        const run = show;
        run.timer = setInterval(() => {
            if (run !== show) return;
            if (reach() < 1) return;
            if (run.index + 1 === run.steps.length) { stopShow(); demo.stop(); return; }
            run.index++;
            run.from = Date.now();
            refresh();
        }, SHOW_STEP_MS);
    }

    function stopArrival() {
        clearInterval(arrival);
        arrival = null;
    }

    /** Clears the badge and builds it up; the light, the glow and the decor wait for it. False when nothing could be sent. */
    function arrive() {
        stopArrival();
        if (arrived || settings.get('buildUp') === false) { arrived = true; return true; }
        const { ref } = layer, { d } = overlay, next = buildUp(overlay, badge, (overlay.h - badge.h) / 2), from = process.hrtime();
        if (!client.pixels(ref, null, Buffer.alloc(d.length))) return false;
        let missed = false;
        arrival = setInterval(() => {
            if (!client || !layer || layer.ref !== ref) { stopArrival(); return; }
            if (!client.ready) return;
            // not the wall clock: the car may set that while the logo builds up
            const passed = process.hrtime(from);
            const { area, bytes, done } = next(passed[0] * 1000 + passed[1] / 1e6);
            if (!client.pixels(ref, [area], bytes)) missed = true;
            // a part that did not get through: the whole picture at the end
            if (!done || missed && !client.pixels(ref, null, Buffer.from(d.buffer, d.byteOffset, d.byteLength))) return;
            stopArrival();
            arrived = true;
            stripesAt = Date.now();
            refresh();
        }, BUILD_STEP_MS);
        return true;
    }

    function dropDecor(keepLayer) {
        if (!decor) return;
        clearInterval(decor.timer);
        if (!keepLayer) client.drop(decor.ref);
        decor = null;
    }

    /** The car's speed, only while something shown goes by it. */
    function followSpeed(wanted) {
        if (wanted === !!speedWatch) return;
        kmh = null;
        if (wanted) {
            speedWatch = watchRetry(signals, SPEED, '1', { statusCarSpeed2: value => {
                const raw = Number(value && value.speedVehicleCentreOfGravity);
                kmh = raw >= 0 && raw < 65000 ? raw * KMH : null;
            } }, log);
        } else {
            speedWatch.stop();
            speedWatch = null;
        }
    }

    function dropBoost(keepLayers) {
        for (const effect of [glow, streaks]) {
            if (!effect) continue;
            clearInterval(effect.timer);
            if (!keepLayers) client.drop(effect.ref);
        }
        glow = streaks = null;
    }

    function stopSway() {
        clearInterval(swinging);
        swinging = null;
    }

    function stopShine() {
        if (shine) { clearTimeout(shine.wait); clearInterval(shine.timer); }
        shine = null;
    }

    function close() {
        stopShow();
        dropDecor(true);
        dropBoost(true);
        stopSway();
        followSpeed(false);
        clearInterval(quiet);
        quiet = null;
        stopShine();
        stopArrival();
        shineDue = true;            // each time the badge appears
        if (client) client.close();
        client = layer = null;
    }

    function refresh() {
        if (stopped) return;
        if (!ready || !settings.get('enabled') && !demo.current()) {
            close();
            return;
        }
        if (!client) {
            client = new ClusterRender('cluster_logo');
            client.on('ready', refresh);
            client.connect();
        }
        if (!client.ready || !String(client.targets).split(',').includes('panel:1920x720')) return;
        if (demo.current() !== 'show') stopShow();
        else if (!show) startShow();
        const logo = selectedLogo(settings, models), boost = boosting();
        const tone = shownTone(settings, boost), hat = decorOf(settings, 'christmasHat');
        const snow = decorOf(settings, 'snow'), look = [logo, tone, hat, snow].join('|');
        if (lastLook !== look) {
            art = plan(logo);
            master = overlay = null;
            lastLook = look;
        }
        const { x, y, w, h } = placement(settings, art);
        const pad = overlayPadding(h);
        const rect = { x: x - pad, y: y - pad, w: w + 2 * pad, h: h + 2 * pad };
        if (layer && (layer.look !== look || layer.rect.h !== rect.h)) {
            // redrawn in the middle of a sweep (the driving mode came in): the new picture gets it
            if (shine) shineDue = true;
            stopShine();
            stopSway();
            stopArrival();
            client.drop(layer.ref);
            layer = null;
        }
        if (!layer) {
            if (!overlay || overlay.h !== rect.h) {
                const name = look + '|' + h;
                if (!pictures.has(name)) {
                    if (!master) master = draw(art, tone);
                    const worn = hat ? hatFor(art, h) : null, letters = downsample(master, w, h);
                    if (pictures.size >= KEPT_PICTURES) pictures.delete(pictures.keys().next().value);
                    const cap = snow ? snowCap(master, w, h, worn && hatSides(h / art.height, 50)) : null;
                    master = null;          // the large drawing is only for this
                    pictures.set(name, { hatImage: worn, badge: letters, cap, overlay: drawOverlay(null, w, h, worn, letters, cap), swayed: new Map() });
                }
                ({ overlay, badge, hatImage } = pictures.get(name));
            }
            const ref = client.image(Object.assign({
                target: 'panel', klass: 'overlay', z: 12, iw: overlay.w, ih: overlay.h,
                sampling: 'bilinear', fps: 25, contend: 0, yield: 1,
            }, rect));
            if (!ref) return;
            const { d } = overlay, building = !arrived && settings.get('buildUp') !== false;
            if (building || client.pixels(ref, null, Buffer.from(d.buffer, d.byteOffset, d.byteLength))) {
                layer = { ref, look, rect };
                tail = wind = 0;
                stripesAt = Date.now();
                swayAt = nextSway();
                if (!quiet) quiet = setInterval(once, QUIET_STEP_MS);
                if (!arrive()) { client.drop(ref); layer = null; return; }
            } else {
                client.drop(ref);
            }
        } else if (layer.rect.x !== rect.x || layer.rect.y !== rect.y) {
            client.set(layer.ref, rect);
            layer.rect = rect;
        }
        if (arrival) return;                // the rest comes once the badge stands
        const previewing = !!demo.current();
        if (boost && !wasBoost || previewing && !wasDemo) { shineDue = true; streaksUntil = Date.now() + SHINE_AFTER_MS + RUN_MS; }
        wasBoost = boost; wasDemo = previewing;
        if (layer && shineDue) {
            shineDue = false;
            // the first XtraBoost of a drive starts at the stripes
            const first = boost && !ignited && glowOf(settings, 'boost') !== 'off';
            if (settings.get('shine') !== false) startShine(pad, first, first ? SHINE_AFTER_MS : undefined);
        }
        followSpeed(!!layer && (snow || hat || decorOf(settings, 'lights') || boost && streaksOf(settings) !== 'off'));
        updateBoost(x, y, h, look, boost);
        updateDecor(x, y, w, h, hat);
    }

    // XtraBoost, or another mode with a glow chosen: the glow breathes by its opacity alone, one picture for all of it; the streaks are drawn as they run
    function updateBoost(x, y, h, look, boost) {
        const name = look + '|' + h, now = Date.now();
        const color = glowOf(settings, group()), wants = color !== 'off', paint = color + '|' + strengthOf(settings);
        // another colour: the old glow draws back before the new one comes
        const other = glow && wants && glow.paint !== paint && glow.name === name;
        if (!layer || glow && (glow.h !== h || wants && !other && (glow.leaving || glow.name !== name)) || streaks && streaks.h !== h) dropBoost();
        if (!layer) return;
        if (glow && (!wants || other) && !glow.leaving) leaveGlow();
        const at = box => ({ x: x + box.x, y: y + box.y, w: box.w, h: box.h });
        const follow = effect => {
            const rect = at(effect.box);
            if (rect.x !== effect.rect.x || rect.y !== effect.rect.y) { client.set(effect.ref, rect); effect.rect = rect; }
        };
        if (glow) follow(glow);
        else if (wants) {
            const picture = pictures.get(name) || { badge, hatImage };
            if (picture.paint !== paint) Object.assign(picture, { paint, glow: drawGlow(picture.badge, picture.hatImage, picture.cap, color, STRENGTHS[strengthOf(settings)].glow) });
            const box = picture.glow, rect = at(box), { image } = box;
            const ref = client.image(Object.assign({ target: 'panel', klass: 'overlay', z: 13, iw: image.w, ih: image.h,
                sampling: 'bilinear', contend: 0, yield: 1 }, rect));
            if (ref && client.pixels(ref, null, Buffer.from(image.d.buffer, image.d.byteOffset, image.d.byteLength))) {
                const fire = boost && !ignited, from = now + SHINE_AFTER_MS + (fire ? IGNITE_MS : 0);
                const lit = { ref, name, h, box, rect, paint, color, level: 1 };
                glow = lit;
                const breathe = () => setInterval(() => {
                    // it comes in at full brightness: the breath starts there
                    const at = Date.now() - from;
                    if (!client || !client.ready || at < 0) return;
                    lit.level = breath(at + 1300);
                    client.set(ref, { opacity: Math.round(100 * lit.level) / 100 });
                }, GLOW_STEP_MS);
                if (!fire) lit.timer = breathe();
                else {
                    ignited = true;
                    client.pixels(ref, null, glowOnTheWay(box, 'ignite', 0, 0));
                    travel(lit, 'ignite', now + SHINE_AFTER_MS, IGNITE_MS, () => {
                        client.pixels(ref, null, Buffer.from(image.d.buffer, image.d.byteOffset, image.d.byteLength));
                        lit.timer = breathe();
                    });
                }
            } else if (ref) client.drop(ref);
        }
        const mode = streaksOf(settings), wanted = boost && (mode === 'always' || show && mode !== 'off' || mode === 'entry' && now < streaksUntil);
        if (streaks && !wanted) { clearInterval(streaks.timer); client.drop(streaks.ref); streaks = null; }
        if (streaks) { follow(streaks); return; }
        if (!wanted) return;
        const box = streakBox(h), rect = at(box);
        const ref = client.image(Object.assign({ target: 'panel', klass: 'overlay', z: 11, iw: box.w, ih: box.h,
            sampling: 'bilinear', fps: 20, contend: 0, yield: 1 }, rect));
        if (!ref) return;
        let runs = 0, before = Date.now(), pace = null;
        const run = () => {
            const at = Date.now(), goal = !show && demo.current() || speedNow() === null ? PREVIEW_PACE : paceOf(speedNow()), always = streaksOf(settings) === 'always' || !!show;
            if (!always && at >= streaksUntil) { refresh(); return; }
            if (!client || !client.ready) return;
            const passed = Math.min(200, at - before) / 1000;
            pace = pace === null ? goal : pace + (goal - pace) * Math.min(1, passed / 0.6);
            runs += passed * runsAt(pace);
            before = at;
            const { d } = drawStreaks(h, runs, STRENGTHS[strengthOf(settings)].streaks * (always ? 0.75 : Math.min(1, (streaksUntil - at) / 500)), pace);
            client.pixels(ref, null, Buffer.from(d.buffer, d.byteOffset, d.byteLength));
        };
        streaks = { ref, h, box, rect, timer: setInterval(run, STREAK_STEP_MS) };
        run();
    }

    /** The glow on its way in or out, picture by picture; done when it is there. */
    function travel(lit, way, from, length, done) {
        clearInterval(lit.timer);
        lit.timer = setInterval(() => {
            const part = (Date.now() - from) / length;
            if (!client || !client.ready || part < 0) return;
            if (part >= 1) { clearInterval(lit.timer); done(); return; }
            client.pixels(lit.ref, null, glowOnTheWay(lit.box, way, part, Date.now()));
        }, SHINE_STEP_MS);
    }

    function leaveGlow() {
        const lit = glow;
        lit.leaving = true;
        travel(lit, 'leave', Date.now(), LEAVE_MS, () => { client.drop(lit.ref); if (glow === lit) glow = null; refresh(); });
    }

    const nextSway = () => Date.now() + SWAY_EVERY_MS[0] + Math.random() * (SWAY_EVERY_MS[1] - SWAY_EVERY_MS[0]);

    /** Where the hat stands: up to its pompom for what falls, up to its brim for what lies on the letters. */
    const hatSides = (unit, reach = 72) => ({ left: (art.hatX - 48) * unit, right: (art.hatX + reach) * unit });

    /** What happens once in a while. The hat waits while the light runs. */
    function once() {
        if (!client || !client.ready || !layer || shine || arrival) return;
        const at = Date.now(), name = layer.look + '|' + badge.h;
        if (settings.get('shine') !== false && at - stripesAt >= STRIPES_EVERY_MS) {
            stripesAt = at;
            startShine(overlayPadding(badge.h), true);
        } else if (!swinging && hatImage && pictures.has(name) && (at >= swayAt || speedNow() / WIND_KMH > BREEZE || tail)) startSway(pictures.get(name));
    }

    // the hat's tail: its own corner of the badge's picture, drawn again over the same picture without the hat. It swings
    // out now and then, and leans and flutters in the wind while the car drives.
    function startSway(picture) {
        const { ref } = layer, { h } = picture.badge, { area } = picture.overlay.bare;
        let before = Date.now(), swing = null;
        const draw = angle => {
            if (!picture.swayed.has(angle)) {
                const part = wearHat(picture.overlay.bare, angle ? hatFor(art, h, angle * SWAY_STEP) : picture.hatImage);
                picture.swayed.set(angle, Buffer.from(part.d.buffer, part.d.byteOffset, part.d.byteLength));
            }
            return client.pixels(ref, [area], picture.swayed.get(angle));
        };
        swinging = setInterval(() => {
            if (!client || !layer || layer.ref !== ref) { stopSway(); return; }
            const at = Date.now(), goal = Math.min(1, (speedNow() || 0) / WIND_KMH);
            wind += (goal - wind) * Math.min(1, Math.max(0, at - before) / GUST_MS);
            before = at;
            if (shine) return;          // the light runs over the brim: it goes on from there
            if (at >= swayAt) { swing = at; swayAt = nextSway(); }
            const u = swing === null ? 1 : (at - swing) / SWAY_MS;
            if (u >= 1 || u < 0) swing = null;
            const step = Math.floor(at / FLUTTER_MS) * FLUTTER_MS, calm = goal <= BREEZE && wind <= BREEZE;
            const lean = calm ? 0 : wind * (0.27 + 0.11 * Math.sin(step / 230) + 0.05 * Math.sin(step / 103));
            const angle = Math.round((lean + (swing === null ? 0 : 0.34 * (1 - wind) * Math.sin(4 * Math.PI * u) * (1 - u))) / SWAY_STEP);
            if (angle !== tail && draw(angle)) tail = angle;
            if (swing === null && calm && !tail) stopSway();
        }, SHINE_STEP_MS);
    }

    // the band of light: at the start, on going into XtraBoost and in the preview
    function startShine(pad, stripes = false, after = stripes ? 0 : SHINE_AFTER_MS) {
        stopShine();
        const length = stripes ? STRIPES_MS : SHINE_MS;
        const run = shine = { sent: false }, { ref } = layer;
        const area = { x: pad, y: pad, w: badge.w, h: badge.h };
        run.wait = setTimeout(() => {
            const from = Date.now();
            run.timer = setInterval(() => {
                if (!client || !layer || layer.ref !== ref) { stopShine(); return; }
                const part = (Date.now() - from) / length, last = part < 0 || part >= 1;
                const sent = client.pixels(ref, [area], shineFrame(overlay, badge, hatImage, pad, last ? 1 : part, last ? 0 : 0.8, stripes));
                if (last && sent) stopShine();
            }, SHINE_STEP_MS);
        }, after);
    }

    function updateDecor(x, y, w, h, hat) {
        const snow = decorOf(settings, 'snow'), lights = decorOf(settings, 'lights') ? lightsOf(settings) : '', { flakes } = STRENGTHS[strengthOf(settings)];
        const key = [w, h, snow, lights, flakes, hat && art.hatX].join('|');
        if (decor && decor.key !== key) dropDecor();
        if (!layer || !snow && !lights) return;
        if (decor && show && !show.parked) { show.parked = true; decor.drawing.parked = -Infinity; }      // the car has stood long enough for the snow to blow off
        const at = box => ({ x: x + box.x, y: y + box.y, w: box.w, h: box.h });
        if (!decor) {
            const drawing = new Decor(w, h, { snow, lights, hat: hat ? hatSides(h / art.height) : null, edge: snow ? topEdge(badge) : [], flakes });
            const tint = u => glowColor(glow.color, u);
            const rect = at(drawing.box);
            const ref = client.image(Object.assign({ target: 'panel', klass: 'overlay', z: 14, iw: rect.w, ih: rect.h,
                sampling: 'nearest', fps: 10, contend: 0, yield: 1 }, rect));
            if (!ref) return;
            const next = () => {
                if (!client || !client.ready) return;
                const { canvas, areas } = drawing.frame(Date.now(), { signal: lights ? signalling() : null, kmh: speedNow(), light: glow && !glow.leaving ? glow.level : 0, tint });
                if (areas) { if (areas.length) client.pixels(ref, areas, pack(canvas, areas)); }
                else client.pixels(ref, null, Buffer.from(canvas.d.buffer, canvas.d.byteOffset, canvas.d.byteLength));
            };
            decor = { key, ref, rect, drawing, box: drawing.box, timer: setInterval(next, DECOR_STEP_MS) };
            next();
            return;
        }
        const rect = at(decor.box);
        if (rect.x !== decor.rect.x || rect.y !== decor.rect.y) { client.set(decor.ref, rect); decor.rect = rect; }
    }

    function indicate(value) {
        const direction = indicator(value), at = Date.now();
        if (!direction) return null;
        if (direction !== signal.direction || at - signal.at > SIGNAL_MS) beat.start(at);
        Object.assign(signal, { direction, at });
        return direction;
    }
    function signalling() {
        const at = Date.now();
        if (show) return step().signal ? { direction: step().signal, phase: (at - show.from) % CYCLE_MS } : null;
        return signal.direction === 'off' || at - signal.at > SIGNAL_MS ? null : { direction: signal.direction, phase: beat.phase(at) };
    }

    function updateReady(value) {
        if (ready === value) return;
        ready = value;
        ignited = arrived = false;
        if (!ready) demo.stop();
        refresh();
    }

    const watch = watchRetry(signals, CONDITION, '1', {
        VehicleCondition: value => updateReady(conditionOf(value && value.statusConditionVehicle) === 10),
    }, log, { onAvailability: available => { if (!available) updateReady(false); } });
    const lamps = beatWatches(beat, indicate, Date.now).map(([iface, instance, handlers]) => watchRetry(signals, iface, instance, handlers, log));
    settings.onChange(refresh);
    app.on('shutdown', () => {
        stopped = true;
        demo.stop();
        lamps.forEach(watch => watch.stop());
        watch.stop();
        close();
    });
    return { demo, state: () => ({ ready, panel: !!layer, connected: !!(client && client.ready) }) };
}

function start(ctx) {
    const { ui, app, spec, background: service } = ctx;
    const profiles = driveProfiles(ctx, PROFILE), settings = profiles.menu;
    const { t, render: renderLanguage } = menuLanguage(ctx);
    const driveRows = profiles.wire({ ui, t });
    const groups = catalog(spec);
    const models = new Set([].concat(...groups.map(item => item[3].slice(1))));
    const changes = new Map();
    function write(key, value, apply) {
        if (changes.get(key) === value) return;
        changes.set(key, value);
        apply(value);
    }

    ui.onClick('CL_ON', () => settings.set('enabled', !settings.get('enabled')));
    for (const [, id, , values] of groups) {
        ui.onClick(id, ({ row }) => { if (row > 0 && values[row]) settings.set('logo', values[row]); });
    }
    // one switch for the decor: it keeps what was chosen, and starts with all of it when nothing was
    const decorated = () => DECOR_KEYS.some(key => decorOf(settings, key));
    ui.onClick('CL_DECOR', () => {
        if (decorated()) { settings.set('decor', false); return; }
        if (!DECOR_KEYS.some(key => settings.get(key) === true)) DECOR_KEYS.forEach(key => settings.set(key, true));
        settings.set('decor', true);
    });
    for (const [id, key] of [['CL_HAT', 'christmasHat'], ['CL_SNOW', 'snow'], ['CL_LIGHTS', 'lights']]) {
        ui.onClick(id, () => {
            const on = settings.get(key) !== true;
            settings.set(key, on);
            // choosing one brings the decor back
            if (on && settings.get('decor') === false) settings.set('decor', true);
        });
    }
    ui.onClick('CL_LIGHTS_COLOR', ({ row }) => { if (LIGHTS[row]) settings.set('lightsColor', LIGHTS[row]); });
    ui.onClick('CL_BUILD', () => settings.set('buildUp', settings.get('buildUp') === false));
    ui.onClick('CL_SHINE', () => settings.set('shine', settings.get('shine') === false));
    ui.onClick('CL_GLOW', ({ row }) => {
        if (!GLOW_KEYS[row]) return;
        if (row) settings.set('glowColor', GLOW_KEYS[row]);
        settings.set('boostGlow', row > 0);
    });
    for (const [id, key] of GLOW_ROWS) ui.onClick(id, ({ row }) => { if (GLOW_KEYS[row]) settings.set(key, GLOW_KEYS[row]); });
    ui.onClick('CL_STRENGTH', ({ row }) => { if (STRENGTH_KEYS[row]) settings.set('strength', STRENGTH_KEYS[row]); });
    ui.onClick('CL_STREAKS', ({ row }) => { if (STREAK_KEYS[row]) settings.set('boostStreaks', STREAK_KEYS[row]); });
    ui.onClick('CL_BOOST', ({ row }) => { if (BOOST_KEYS[row]) settings.set('boostLook', BOOST_KEYS[row]); });
    ui.onClick('CL_SILVER', ({ row }) => { if (TONE_KEYS[row]) settings.set('silver', TONE_KEYS[row]); });
    const slider = ui.comp('CL_SIZE');
    if (slider) slider.on('changed', step => { if (Number.isInteger(step) && SIZES[step]) settings.set('size', step); });

    for (const [name, axis, delta] of DIRECTIONS) {
        ui.onClick('CL_' + name, () => {
            const rect = placement(settings, plan(selectedLogo(settings, models)));
            const extent = axis === 'x' ? rect.w : rect.h;
            const limit = axis === 'x' ? PANEL.w : PANEL.h;
            const from = rect[axis];
            const to = Math.max(0, Math.min(limit - extent, from + delta));
            if (to !== from) settings.set(axis, to + Math.floor(extent / 2) - PANEL[axis]);
        });
    }
    ui.onClick('CL_RESET', () => {
        settings.set('x', 0);
        settings.set('y', 0);
    });
    if (service) {
        ui.onClick('CL_DEMO', () => service.demo.toggle('panel'));
        ui.onClick('CL_SHOW', () => service.demo.toggle('show'));
        ui.onClick('CL_STOP', service.demo.stop);
    }

    function render() {
        if (!ui.isVisible('MAIN')) return;
        const fresh = renderLanguage();
        if (fresh) changes.clear();
        driveRows.render(fresh);
        const logo = selectedLogo(settings, models), enabled = settings.get('enabled');
        const step = sizeStep(settings.get('size'));
        write('CL_ON', enabled, value => ui.checked('CL_ON', value));
        for (const [, id, , values] of groups) {
            write(id, Math.max(0, values.indexOf(logo)), value => ui.selected(id, value));
        }
        write('CL_DECOR', decorated(), value => ui.checked('CL_DECOR', value));
        write('CL_HAT', settings.get('christmasHat') === true, value => ui.checked('CL_HAT', value));
        write('CL_SNOW', settings.get('snow') === true, value => ui.checked('CL_SNOW', value));
        write('CL_LIGHTS', settings.get('lights') === true, value => ui.checked('CL_LIGHTS', value));
        write('CL_LIGHTS_COLOR', LIGHTS.indexOf(lightsOf(settings)), value => ui.selected('CL_LIGHTS_COLOR', value));
        write('CL_BUILD', settings.get('buildUp') !== false, value => ui.checked('CL_BUILD', value));
        write('CL_SHINE', settings.get('shine') !== false, value => ui.checked('CL_SHINE', value));
        write('CL_GLOW', GLOW_KEYS.indexOf(glowOf(settings, 'boost')), value => ui.selected('CL_GLOW', value));
        for (const [id, key] of GLOW_ROWS) write(id, Math.max(0, GLOW_KEYS.indexOf(settings.get(key))), value => ui.selected(id, value));
        write('CL_STRENGTH', STRENGTH_KEYS.indexOf(strengthOf(settings)), value => ui.selected('CL_STRENGTH', value));
        write('CL_STREAKS', STREAK_KEYS.indexOf(streaksOf(settings)), value => ui.selected('CL_STREAKS', value));
        write('CL_BOOST', BOOST_KEYS.indexOf(boostLook(settings)), value => ui.selected('CL_BOOST', value));
        write('CL_SILVER', TONE_KEYS.indexOf(toneOf(settings)), value => ui.selected('CL_SILVER', value));
        write('CL_SIZE', step, value => {
            ui.cells('CL_SIZE', 0, { TextDescription: t('Height ', 'Inaltime ') + SIZES[value] + ' px' });
            if (slider && slider.setStepValue) slider.setStepValue(value);
        });
        const { x, y, w, h } = placement(settings, plan(logo));
        const position = t('Position ', 'Pozitie ') + (x + Math.floor(w / 2)) + ', ' + (y + Math.floor(h / 2)) + ' px';
        write('CL_POS', position, value => ui.text('CL_POS', value));
        const state = service && service.state();
        let status = t('Selected: ', 'Selectat: ') + logo;
        if (service && service.demo.current()) status += t(' | Preview active', ' | Previzualizare activa');
        if (state && (enabled || service.demo.selected()) && !state.panel) {
            status += !state.ready ? t(' | Waiting for READY', ' | Asteapta READY') :
                !state.connected ? t(' | Waiting for cluster-render', ' | Asteapta cluster-render') :
                    t(' | Full cluster unavailable', ' | Bord indisponibil');
        }
        write('CL_STATUS', status, value => ui.text('CL_STATUS', value));
    }

    settings.onChange(render);
    let timer;
    function visible(open) {
        clearInterval(timer);
        if (!open) {
            if (service) service.demo.stop();
            return;
        }
        changes.clear();
        render();
        timer = setInterval(render, 1000);
    }
    ui.onVisible((screen, open) => { if (screen === 'MAIN') visible(open); });
    app.on('shutdown', () => visible(false));
    visible(ui.isVisible('MAIN'));
}

mgu.run({ background, start });
