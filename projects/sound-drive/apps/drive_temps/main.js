'use strict';

const mgu = require('./kit/mgu');
const { conditionOf } = require('./kit/car');
const { ScaledCanvas } = require('./kit/canvas');
const { displayPreview } = require('./kit/display-preview');
const { menuLanguage } = require('./kit/menu-language');
const { driveProfiles } = require('./kit/drive-profile');
// what each driving mode keeps of its own (Sport: the settings themselves; Comfort: its own copy)
const PROFILE = { veil: true, keys: ['hudMode', 'clusterMode', 'hud', 'hudLayout', 'hudX', 'hudY', 'hudSize', 'cluster', 'clusterLayout', 'clusterX', 'clusterY',
    'clusterSize', 'cold', 'coldSize', 'coldX', 'coldY'], enables: ['hud', 'cluster', 'cold'],
    cluster: ['clusterMode', 'cluster', 'clusterLayout', 'clusterX', 'clusterY', 'clusterSize', 'cold', 'coldSize', 'coldX', 'coldY'] };
const { ReadOnlyDiag } = require('./kit/readonly-diag');
const { watchRetry } = require('./kit/watch-retry');
const { withFade } = require('./kit/fade-render');
const ClusterRender = withFade(require('./cluster_render_client').ClusterRender);
const { Temperatures, SENSORS, decode } = require('./temperature');
const { WIDTH: ICON_W, HEIGHT: ICON_H, SCALE: ICON_SCALE, renderColdIcon } = require('./cold-icon');

const CONDITION = 'de.bmw.infrastructure.VehicleCondition';
const CDS = 'de.bmw.infotainment.vehicle.CDS';
const BASIC = 'de.bmw.infrastructure.analytics.BasicDataSet';
const TARGETS = {
    hud: { w: 800, h: 480, tx: 400, ty: 180, key: 'hud' },
    panel: { w: 1920, h: 720, tx: 960, ty: 610, key: 'cluster' },
};
const COLD_TARGET = Object.assign({}, TARGETS.panel, { tx: 1280, ty: 110, key: 'cold' });
const CONTROLS = Object.assign({ cold: COLD_TARGET }, TARGETS);
const LAYOUTS = {
    horizontal: { w: 292, h: 56, dx: 94, dy: 0 },
    vertical: { w: 104, h: 168, dx: 0, dy: 56 },
};
const LAYOUT_KEYS = Object.keys(LAYOUTS);
const LOOKS = ['arc', 'numbers'];
// the arc: three thin stripes in the M colours, growing together
const ARC = { r: 28, stripe: 2.1, pitch: 2.7, from: -120, to: 120, colors: ['#5aaaf0', '#4466c8', '#ee4352'], track: [96, 106, 114, 95] };
const SCALE = 2;
const COLD = '#68caff', WARM = '#ffffff', HOT = '#ff3b30', UNIT = '#a3adb2';
const SIZES = [70, 80, 90, 100, 110, 120, 130];

const MODES = ['warm', 'always'];

/** Does this display keep the temperatures once warm? One choice each; an older version's common one until then. */
function keeps(settings, key) {
    const own = settings.get(key + 'Mode');
    return (MODES.includes(own) ? own : settings.get('mode')) === 'always';
}

function layoutOf(settings, key) {
    return settings.get(key + 'Layout') === 'vertical' ? 'vertical' : 'horizontal';
}

function place(settings, target, layout = LAYOUTS[layoutOf(settings, target.key)]) {
    const { w, h, tx, ty, key } = target;
    const scale = (SIZES[settings.get(key + 'Size')] || 100) / 100;
    const width = Math.round(layout.w * scale), height = Math.round(layout.h * scale);
    const clamp = (value, max) => Math.max(0, Math.min(max, Math.round(value)));
    const x = clamp(tx + Number(settings.get(key + 'X') || 0) - width / 2, w - width);
    const y = clamp(ty + Number(settings.get(key + 'Y') || 0) - height / 2, h - height);
    return { x, y, w: width, h: height };
}

function placeCold(settings) {
    return place(settings, COLD_TARGET, { w: ICON_W, h: ICON_H });
}

function drawArc(cv, label, text, x, y, part, hot) {
    const { r, stripe, pitch, from, to, colors, track } = ARC, style = { align: 'center', font: 'bold', literal: true };
    if (hot) cv.arc(x, y, r - 2 * pitch - stripe, r, from, to, HOT);
    else colors.forEach((color, index) => {
        const outer = r - index * pitch;
        cv.arc(x, y, outer - stripe, outer, from, to, track);
        if (part > 0) cv.arc(x, y, outer - stripe, outer, from, from + (to - from) * part, color);
    });
    cv.text(text, x, y + 7.5, 18, '#102136', style);
    cv.text(text, x, y + 6, 18, hot ? HOT : WARM, style);
    cv.text('°', x + cv.textWidth(text, 18, style) / 2 + 1, y + 6, 17, hot ? HOT : UNIT, { font: 'light', literal: true });
    cv.text(label, x, y + 24, 9, '#172435', style);
    cv.text(label, x, y + 23, 9, hot ? HOT : UNIT, style);
}

function renderCard(readings, romanian, layout = LAYOUTS.horizontal, look = 'numbers') {
    const { w, h, dx, dy } = layout;
    const cv = new ScaledCanvas(w, h, SCALE).clear();
    const style = { align: 'center', font: 'bold', literal: true };
    readings.forEach(({ sensor, value, hot, warm }, index) => {
        const offset = index - (readings.length - 1) / 2;
        const x = w / 2 + offset * dx, y = (h - 56) / 2 + offset * dy;
        const label = sensor.label[romanian ? 1 : 0];
        // how far it has warmed up; full and red when too hot
        const part = hot ? 1 : Math.max(0, Math.min(1, value / warm));
        if (look === 'arc') { drawArc(cv, label, String(Math.round(value)), x, y + 29, part, hot); return; }
        cv.text(label, x, y + 15, 12, '#172435', style);
        cv.text(label, x, y + 14, 12, hot ? HOT : '#f3f7fd', style);
        const text = String(Math.round(value)), color = hot ? HOT : value < warm ? COLD : WARM;
        cv.text(text, x, y + 43, 28, '#102136', style);
        cv.text(text, x, y + 41, 28, color, style);
        cv.text('°', x + cv.textWidth(text, 28, style) / 2 + 1, y + 41, 26, hot ? HOT : UNIT, { font: 'light', literal: true });
        const bar = 46;
        cv.fillRect(x - bar / 2, y + 48, bar, 2, [163, 173, 178, 90]);
        cv.fillRect(x - bar / 2, y + 48, bar * part, 2, color);
    });
    const pixels = cv.canvas.d;
    return Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
}

function background(ctx) {
    const { app, signals, log } = ctx;
    const settings = driveProfiles(ctx, PROFILE).live;
    const readings = new Temperatures(), layers = new Map();
    let ready = false, stopped = false, cycle = 0, client, connected = false, link, ticking, pollAt = 0;
    let egsUnsupported = false, egsPending = false, iconPixels;
    const preview = displayPreview(signals, log, () => ready && !stopped, draw);
    const active = () => ready && (settings.get('hud') || settings.get('cluster'));

    const always = () => Object.values(TARGETS).some(({ key }) => settings.get(key) && keeps(settings, key));

    const monitor = () => active() || (ready && settings.get('cold'));

    function close() {
        const current = client;
        client = null; connected = false; layers.clear();
        if (current) current.close();
    }

    function draw() {
        if (stopped) return;
        const sample = preview.current(), now = Date.now();
        const demo = sample === 'hot' ? 'hot' : !!sample;
        const cold = sample === 'cold' || (!sample && ready && settings.get('cold') && readings.engineCold(settings, now));
        const shown = new Map(Object.entries(TARGETS).map(([surface, { key }]) => {
            const wanted = sample ? sample === surface || sample === 'hot' && (settings.get(key) || surface === 'hud' && !settings.get('cluster')) :
                active() && settings.get(key);
            return [surface, wanted ? readings.visible(settings, now, demo, keeps(settings, key)) : []];
        }));
        if (![...shown.values()].some(values => values.length) && !cold) { close(); return; }
        if (!client) {
            const current = client = new ClusterRender('drive_temps');
            current.on('ready', () => { if (client === current) { connected = true; draw(); } });
            current.on('disconnected', () => { if (client === current) connected = false; });
            current.connect();
        }
        if (!connected) return;
        if (client.veil) client.veil(!sample && settings.veiled());
        const romanian = settings.get('menuLanguage') === 'ro';
        const look = settings.get('look') === 'numbers' ? 'numbers' : 'arc';
        const textures = new Map();
        for (const [surface, target] of Object.entries(TARGETS)) {
            let layer = layers.get(surface);
            const values = shown.get(surface);
            const key = JSON.stringify([romanian, look, values.map(item => [item.sensor.id, Math.round(item.value), item.hot, item.warm])]);
            const alarm = values.filter(item => item.hot).map(item => item.sensor.id).join();
            const offered = client.targets.split(',').includes(surface + ':' + target.w + 'x' + target.h);
            if (!offered || !values.length) {
                if (layer) { client.drop(layer.ref); layers.delete(surface); }
                continue;
            }
            const layoutKey = layoutOf(settings, target.key), layout = LAYOUTS[layoutKey];
            const rect = place(settings, target, layout), at = JSON.stringify(rect);
            if (layer && layer.layoutKey !== layoutKey) {
                client.drop(layer.ref); layers.delete(surface); layer = null;
            }
            if (!layer) {
                // on the HUD the top class, over a theme's own HUD; on the cluster the overlays, as before
                const ref = client.image(Object.assign({ target: surface, klass: surface === 'hud' ? 'alert' : 'overlay', z: (surface === 'hud' ? 900 : 0) + 14,
                    iw: layout.w * SCALE, ih: layout.h * SCALE, sampling: 'bilinear', fps: 2, contend: 0, yield: 1 }, rect));
                if (!ref) continue;
                layer = { ref, at, layoutKey };
                layers.set(surface, layer);
            } else if (layer.at !== at) {
                client.set(layer.ref, rect);
                layer.at = at;
            }
            if (key !== layer.key) {
                const texture = layoutKey + key;
                if (!textures.has(texture)) textures.set(texture, renderCard(values, romanian, layout, look));
                if (client.pixels(layer.ref, null, textures.get(texture))) layer.key = key;
            }
            if (alarm && alarm !== layer.alarm && client.pulse) client.pulse(layer.ref);
            layer.alarm = alarm;
        }
        let icon = layers.get('cold');
        const panel = client.targets.split(',').includes('panel:1920x720');
        if (cold && panel) {
            const rect = placeCold(settings), at = JSON.stringify(rect);
            if (!icon) {
                const ref = client.image(Object.assign({ target: 'panel', klass: 'overlay', z: 15,
                    iw: ICON_W * ICON_SCALE, ih: ICON_H * ICON_SCALE, sampling: 'bilinear', contend: 0, yield: 1 }, rect));
                if (!ref) return;
                icon = { ref, at, uploaded: false };
                layers.set('cold', icon);
            } else if (icon.at !== at) {
                client.set(icon.ref, rect);
                icon.at = at;
            }
            if (!icon.uploaded) {
                if (!iconPixels) {
                    const { d } = renderColdIcon();
                    iconPixels = Buffer.from(d.buffer, d.byteOffset, d.byteLength);
                }
                icon.uploaded = client.pixels(icon.ref, null, iconPixels);
            }
        } else if (icon) {
            client.drop(icon.ref);
            layers.delete('cold');
        }
    }

    async function readGearbox(now) {
        if (egsPending || egsUnsupported || now < pollAt || !settings.get('gearbox') ||
            readings.get('gearboxSignal', now) !== null ||
            !always() && settings.get('hotAlert') === false && readings.warmed.has('gearbox')) return;
        const generation = cycle;
        egsPending = true;
        pollAt = now + 30000;
        try {
            if (!link) {
                link = await new ReadOnlyDiag(signals, log).init();
                if (!link.ready) { link = null; return; }
            }
            if (!active() || stopped || generation !== cycle) return;
            link.wake(0x18);
            const reply = await link.read(0x18, 0x6000, 1500);
            if (!active() || stopped || generation !== cycle) return;
            if (reply && reply[0] === 0x7F && reply[1] === 0x22 && [0x11, 0x12, 0x31].includes(reply[2])) {
                egsUnsupported = true;
            } else if (reply && reply[0] === 0x62 && reply[1] === 0x60 && reply[2] === 0x00 && reply.length >= 4) {
                const value = decode(reply[3], -40);
                if (value !== null) {
                    readings.observe('gearbox', value, Date.now());
                    pollAt = Date.now() + (readings.warmed.has('gearbox') ? 20000 : 8000);
                    draw();
                }
            }
        } catch (error) {
            if (log) log.warn('Gearbox temperature: ' + error.message);
        } finally { egsPending = false; }
    }

    function tick() {
        if (stopped) return;
        if (monitor() && !ticking) {
            ticking = setInterval(tick, 2000);
            if (ticking.unref) ticking.unref();
        } else if (!monitor() && ticking) {
            clearInterval(ticking); ticking = null;
        }
        if (active()) readGearbox(Date.now());
        else if (link && egsPending) link.cancel();
        draw();
    }

    const watches = [];
    watches.push(
        watchRetry(signals, CONDITION, '1', { VehicleCondition: value => {
            const next = conditionOf(value && value.statusConditionVehicle) === 10;
            if (next === ready) return;
            ready = next; cycle++; readings.reset(); pollAt = Date.now() + 5000;
            if (!ready) preview.stop();
            else { if (watches[1]) watches[1].refresh(); if (watches[2]) watches[2].refresh(); }
            tick();
        } }, log, { pollMs: 10000 }),
        watchRetry(signals, CDS, '1', { statusEngineTemperature: value => {
            if (ready) { readings.engine(value, Date.now()); draw(); }
        } }, log, { pollMs: 5000, poll: monitor }),
        watchRetry(signals, BASIC, '1', { basicDataSet: value => {
            if (ready) { readings.gearboxSignal(value, Date.now()); draw(); }
        } }, log),
    );
    settings.onChange(key => {
        if (typeof key === 'string' && key.endsWith('Warm')) readings.warmed.delete(key.slice(0, -4));
        tick();
    });
    app.on('shutdown', () => {
        stopped = true;
        clearInterval(ticking);
        if (link) link.cancel();
        preview.stop();
        close();
        watches.forEach(watch => watch.stop());
    });
    return { preview, snapshot: () => ({ ready, live: readings.visible(settings, Date.now(), false, always()).length, hot: readings.hot.size > 0,
        readings: SENSORS.map(sensor => readings.get(sensor.id, Date.now())) }) };
}

function start(ctx) {
    const { ui, app, background: service } = ctx;
    const profiles = driveProfiles(ctx, PROFILE), settings = profiles.menu;
    const { t, render: renderLanguage } = menuLanguage(ctx);
    const driveRows = profiles.wire({ ui, t });
    const changes = new Map();
    function write(key, value, apply) { if (changes.get(key) !== value) { changes.set(key, value); apply(value); } }
    const select = (id, key, values) => ui.onClick(id, ({ row }) => {
        if (values[row] !== undefined) settings.set(key, values[row]);
    });
    const toggle = (id, key) => ui.onClick(id, () => settings.set(key, !settings.get(key)));
    const slider = (id, key, toSetting) => {
        const control = ui.comp(id);
        if (control && control.on) control.on('changed', step => {
            if (Number.isInteger(step)) settings.set(key, toSetting(step));
        });
    };
    select('DT_LOOK', 'look', LOOKS);
    for (const [index, sensor] of SENSORS.entries()) {
        toggle('DT_SENSOR' + index, sensor.id);
        slider('DT_WARM' + index, sensor.id + 'Warm',
            step => Math.min(sensor.max, Math.max(sensor.min, sensor.min + 5 * step)));
    }
    for (const [index, sensor] of SENSORS.entries()) {
        slider('DT_HOT' + index, sensor.id + 'Hot',
            step => Math.min(sensor.hotMax, Math.max(sensor.hotMin, sensor.hotMin + 5 * step)));
    }
    for (const [surface, target] of Object.entries(CONTROLS)) {
        const prefix = 'DT_' + surface.toUpperCase(), key = target.key;
        toggle(prefix + '_ON', key);
        if (surface !== 'cold') {
            select(prefix + '_LAYOUT', key + 'Layout', LAYOUT_KEYS);
            select(prefix + '_MODE', key + 'Mode', MODES);
        }
        slider(prefix + '_SIZE', key + 'Size', step => Math.max(0, Math.min(6, step)));
        for (const [dir, axis, step] of [['LEFT', 'X', -10], ['RIGHT', 'X', 10], ['UP', 'Y', -10], ['DOWN', 'Y', 10]]) {
            ui.onClick(prefix + '_' + dir, () => {
                const keyAxis = key + axis, extent = axis === 'X' ? target.w : target.h;
                const centre = axis === 'X' ? target.tx : target.ty, rect = surface === 'cold' ? placeCold(settings) : place(settings, target);
                const half = (axis === 'X' ? rect.w : rect.h) / 2;
                const value = Math.max(Math.ceil(half - centre), Math.min(Math.floor(extent - centre - half),
                    Number(settings.get(keyAxis) || 0) + step));
                if (value !== settings.get(keyAxis)) settings.set(keyAxis, value);
            });
        }
        ui.onClick(prefix + '_RESET', () => { settings.set(key + 'X', 0); settings.set(key + 'Y', 0); });
        if (service) ui.onClick(prefix + '_DEMO', () => service.preview.toggle(surface));
    }
    toggle('DT_HOT_ON', 'hotAlert');
    if (service) ui.onClick('DT_HOT_DEMO', () => service.preview.toggle('hot'));
    if (service) ui.onClick('DT_STOP', service.preview.stop);

    function render() {
        if (!ui.isVisible('MAIN')) return;
        const fresh = renderLanguage();
        if (fresh) changes.clear();
        driveRows.render(fresh);
        const state = service && service.snapshot();
        const status = service && service.preview.current() ? t('Demo active', 'Demo activ') :
            !state || !state.ready ? t('Waiting for READY', 'Asteapta READY') :
                state.hot ? t('Too hot: ease off', 'Prea fierbinte: ia piciorul') :
                state.live ? t('Temperatures visible', 'Temperaturi afisate') :
                    t('Warm: hidden until something overheats', 'Cald: ascuns pana se incinge ceva');
        write('DT_STATUS', status, v => ui.text('DT_STATUS', v));
        write('DT_LOOK', settings.get('look') === 'numbers' ? 1 : 0, v => ui.selected('DT_LOOK', v));
        for (const [index, sensor] of SENSORS.entries()) {
            const id = 'DT_WARM' + index, limit = settings.get(sensor.id + 'Warm');
            write(sensor.id, settings.get(sensor.id), v => ui.checked('DT_SENSOR' + index, v));
            const reading = state && state.readings[index];
            const text = t(...sensor.label) + ' · ' + (Number.isFinite(reading) ? reading + ' °C' : '—');
            write('DT_LIVE' + index, text, v => ui.text('DT_LIVE' + index, v));
            write(id, limit, v => {
                ui.cells(id, 0, { TextDescription: t('Warm at ', 'Cald la ') + v + ' °C' });
                const component = ui.comp(id);
                if (component && component.setStepValue) component.setStepValue((v - sensor.min) / 5);
            });
        }
        write('DT_HOT_ON', settings.get('hotAlert') !== false, v => ui.checked('DT_HOT_ON', v));
        for (const [index, sensor] of SENSORS.entries()) {
            const id = 'DT_HOT' + index, limit = Number(settings.get(sensor.id + 'Hot')) || sensor.hot;
            write(id, limit, v => {
                ui.cells(id, 0, { TextDescription: t(...sensor.label) + t(' alert at ', ' alerta la ') + v + ' °C' });
                const component = ui.comp(id);
                if (component && component.setStepValue) component.setStepValue((v - sensor.hotMin) / 5);
            });
        }
        for (const [surface, { key }] of Object.entries(CONTROLS)) {
            const prefix = 'DT_' + surface.toUpperCase(), id = prefix + '_SIZE';
            write(prefix + '_ON', settings.get(key), v => ui.checked(prefix + '_ON', v));
            if (surface !== 'cold') {
                write(prefix + '_LAYOUT', LAYOUT_KEYS.indexOf(layoutOf(settings, key)), v => ui.selected(prefix + '_LAYOUT', v));
                write(prefix + '_MODE', keeps(settings, key) ? 1 : 0, v => ui.selected(prefix + '_MODE', v));
            }
            write(id, settings.get(key + 'Size'), step => {
                ui.cells(id, 0, { TextDescription: t('Size ', 'Marime ') + SIZES[step] + '%' });
                const component = ui.comp(id);
                if (component && component.setStepValue) component.setStepValue(step);
            });
            const position = t('Offset ', 'Decalaj ') + settings.get(key + 'X') + ', ' + settings.get(key + 'Y') + ' px';
            write(prefix + '_POS', position, v => ui.text(prefix + '_POS', v));
        }
    }
    settings.onChange(render);
    let timer;
    function visible(open) {
        clearInterval(timer);
        if (!open) { if (service) service.preview.stop(); return; }
        changes.clear(); render();
        timer = setInterval(render, 1000);
    }
    ui.onVisible((screen, open) => { if (screen === 'MAIN') visible(open); });
    app.on('shutdown', () => visible(false));
    visible(ui.isVisible('MAIN'));
}

mgu.run({ background, start });
