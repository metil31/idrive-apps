'use strict';

const ROWS_PER_PAGE = 5;
const LINE_LIMIT = 48;

function sourceName(source) {
    const names = {
        statusMSystem: 'M Drive',
        operationMModeButtons: 'M buttons',
        operationModeButtons: 'Mode buttons',
        statusAudioVolumeButton: 'Wheel vol',
        statusSpecialFunctionButton: 'Wheel special 1',
        statusSpecialFunctionButton2: 'Wheel special 2',
    };
    return names[source] || 'FES';
}

function reportPages(capture, romanian) {
    const t = (en, ro) => romanian ? ro : en;
    const lines = [];
    function add(label, details) {
        const value = typeof details === 'string' ? details.replace(/[\x00-\x1f\x7f]/g, ' ') : '';
        const first = LINE_LIMIT - label.length - 1;
        lines.push(value ? label + ' ' + value.slice(0, first) : label);
        for (let i = first; i < value.length; i += LINE_LIMIT - 2) {
            lines.push('  ' + value.slice(i, i + LINE_LIMIT - 2));
        }
    }

    for (const raw of capture.toString('utf8').trim().split('\n')) {
        let row;
        try { row = JSON.parse(raw); } catch (_) { continue; }
        if (!row || !Number.isFinite(row.ms)) continue;
        const time = (row.ms / 1000).toFixed(2) + 's';
        const data = row.details || {};
        switch (row.event) {
        case 'start':
            for (const sample of Array.isArray(data.baseline) ? data.baseline : []) {
                add(time + ' ' + sourceName(sample.source) + ' ' + t('start:', 'initial:'),
                    sample.source === 'statusMSystem' && (sample.value || '').includes('SIGNAL_UNBEFUELLT') ?
                        t('see changes below', 'vezi schimbarile de mai jos') : sample.value || t('no data', 'fara date'));
            }
            break;
        case 'manual-marker':
            add(time + ' ' + t('Manual marker:', 'Marcaj manual:'), data.button);
            break;
        case 'signal':
        case 'button-signal':
            add(time + ' ' + sourceName(data.source) + ':', data.value);
            break;
        case 'unavailable':
            add(time + ' ' + sourceName(data.source) + ':', t('unavailable', 'indisponibil'));
            break;
        case 'stop':
            add(time + ' ' + t('Capture stopped', 'Captura oprita'));
            break;
        }
    }

    if (!lines.length) return [[t('No recorded events', 'Niciun eveniment inregistrat')]];
    const pages = [];
    for (let i = 0; i < lines.length; i += ROWS_PER_PAGE) pages.push(lines.slice(i, i + ROWS_PER_PAGE));
    return pages;
}

module.exports = { reportPages, ROWS_PER_PAGE, sourceName };
