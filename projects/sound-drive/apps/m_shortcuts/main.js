'use strict';

const mgu = require('./kit/mgu');
const { menuLanguage } = require('./kit/menu-language');
const { watchRetry } = require('./kit/watch-retry');
const { captureLog } = require('./capture');
const { createExport } = require('./export');

const MODES = ['off', 'hybrid', 'sport'];
const MODE_LABELS = ['Off', 'Hybrid', 'Sport'];

const SOURCES = [
    { id: 'MS_FES', label: ['Driving mode', 'Mod de condus'],
        iface: 'de.bmw.infotainment.drivingexcitement.FES', field: 'statusFESVehicleDynamicSwitchHMI', select: value => value.actualValueModeDrivingExperience },
    { id: 'MS_MDRIVE', label: ['M Drive', 'M Drive'],
        iface: 'de.bmw.infotainment.misc.MDrive', field: 'statusMSystem' },
];

function signature(value) {
    if (Array.isArray(value)) return '[' + value.map(signature).join(',') + ']';
    if (value !== null && typeof value === 'object') {
        return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + signature(value[key])).join(',') + '}';
    }
    return JSON.stringify(value);
}

function start(ctx) {
    const { app, ui, signals, settings, log, dataDir } = ctx;
    const { t, render: renderLanguage } = menuLanguage(ctx);
    const rows = new Map(SOURCES.map(source => [source.id, { value: null, mode: '', changes: 0 }]));
    const drawn = new Map();
    let watches = [], demo = null;
    const capture = captureLog(dataDir, render);
    let exportState = 'idle', addresses = [], address = 0;
    const download = createExport(dataDir, capture.status().file, (state, urls = []) => {
        exportState = state;
        addresses = urls;
        address = 0;
        render();
    });

    function display(id, text) {
        if (drawn.get(id) === text) return;
        drawn.set(id, text);
        ui.text(id, text);
    }

    function render() {
        if (!ui.isVisible('MAIN')) return;
        if (renderLanguage()) drawn.clear();
        for (const source of SOURCES) {
            const row = rows.get(source.id);
            const status = row.value === null ? t('No data', 'Fara date') :
                row.changes + ' ' + t('changes', 'schimbari');
            display(source.id, [t(...source.label), row.mode, status].filter(Boolean).join(' · '));
        }
        const status = capture.status();
        const captureText = status.error ? t('Could not write capture', 'Captura nu a putut fi salvata') :
            status.active ? t('Recording', 'Inregistreaza') + ' · ' + status.entries :
                status.entries ? t('Saved', 'Salvata') + ' · ' + status.file : t('Ready', 'Pregatit');
        display('MS_CAPTURE_STATUS', captureText);
        const exportLabels = {
            idle: t('Phone on the same network', 'Telefon pe aceeasi retea'),
            missing: t('Save a capture first', 'Salveaza mai intai o captura'),
            network: t('No local IPv4 connection', 'Fara conexiune IPv4 locala'),
            error: t('Download could not start', 'Descarcarea nu a putut porni'),
            expired: t('Download link expired', 'Linkul de descarcare a expirat'),
        };
        display('MS_EXPORT_STATUS', addresses[address] || exportLabels[exportState]);
        for (const button of ['M1', 'M2']) {
            const id = 'MS_ASSIGN_' + button;
            const selected = Math.max(0, MODES.indexOf(settings.get(button.toLowerCase() + 'Mode')));
            if (drawn.get(id) !== selected) { drawn.set(id, selected); ui.selected(id, selected); }
        }
        display('MS_PROFILE', t('Demo mode', 'Mod demo') + ' · ' + (demo || '—'));
    }

    function close() {
        capture.stop('menu-closed');
        download.stop();
        exportState = 'idle'; addresses = []; address = 0;
        for (const watch of watches) watch.stop();
        watches = [];
        for (const row of rows.values()) { row.value = null; row.mode = ''; }
    }

    function visible(open) {
        if (!open) { close(); return; }
        drawn.clear();
        if (!watches.length) watches = SOURCES.map(source => {
            const row = rows.get(source.id);
            return watchRetry(signals, source.iface, '1', {
                [source.field]: value => {
                    const sample = source.select && value != null ? source.select(value) : value;
                    if (sample === undefined || sample === null) return;
                    const next = signature(sample);
                    const previous = row.value;
                    if (previous !== null && previous !== next) row.changes++;
                    row.value = next;
                    if (source.select) row.mode = String(sample);
                    if (previous !== next) capture.add('signal', {
                        source: source.field, value: next.slice(0, 512),
                    });
                    render();
                },
            }, log, {
                pollMs: 2000,
                onAvailability(available) {
                    if (!available && row.value !== null) {
                        row.value = null; row.mode = '';
                        capture.add('unavailable', { source: source.field });
                        render();
                    }
                },
            });
        });
        render();
    }

    ui.onClick('MS_RESET', () => {
        for (const row of rows.values()) row.changes = 0;
        render();
    });
    ui.onClick('MS_START', () => capture.start(SOURCES.map(source => ({
        source: source.field, value: (rows.get(source.id).value || '').slice(0, 512),
    }))));
    ui.onClick('MS_STOP', () => capture.stop('manual'));
    ui.onClick('MS_EXPORT', () => {
        capture.stop('export');
        download.start();
    });
    ui.onClick('MS_EXPORT_NEXT', () => {
        if (addresses.length < 2) return;
        address = (address + 1) % addresses.length;
        render();
    });
    for (const button of ['M1', 'M2']) {
        const key = button.toLowerCase() + 'Mode';
        ui.onClick('MS_MARK_' + button, () => capture.add('manual-marker', { button }));
        ui.onClick('MS_ASSIGN_' + button, ({ row }) => {
            if (MODES[row]) settings.set(key, MODES[row]);
        });
        ui.onClick('MS_' + button, () => {
            const mode = Math.max(0, MODES.indexOf(settings.get(key)));
            demo = button + ' · ' + (mode === 0 ? t('Off', 'Oprit') : MODE_LABELS[mode]);
            render();
        });
    }
    ui.onVisible((screen, open) => { if (screen === 'MAIN') visible(open); });
    settings.onChange(render);
    app.on('shutdown', close);
    visible(ui.isVisible('MAIN'));
}

mgu.run({ start });
