'use strict';

const fs = require('fs');

const CATALOG = '/etc/oap/someip/someip-interfaces.json';
const ITEM_LIMIT = 40;
const LINE_LIMIT = 48;
const WHEEL = /steering.?wheel|multifunction|lenkrad|mfl(?=$|_|button|key|switch)|(?:^|_)mfl(?:_|$)/i;
const BUTTON = /push.?button|button|taste|hard.?key|key.?event|switch.?state|input.?event/i;
const MPRESET = /(?:^|[^a-z0-9])m[12](?:[^a-z0-9]|$)|m(?:1|2)(?:button|key|switch)|m.?drive.*(?:button|key|switch)/i;
const INPUT_INTERFACE = /control.?elements|input|hard.?key|m.?drive/i;

function members(collection) {
    if (Array.isArray(collection)) return collection.filter(item => item && typeof item.name === 'string').map(item => [item.name, item]);
    return collection && typeof collection === 'object' ? Object.entries(collection) : [];
}

function inputCandidates(catalog) {
    const matches = [];
    for (const [iface, definition] of members(catalog && catalog.interfaces)) {
        if (!definition || typeof definition !== 'object') continue;
        for (const [kind, collection] of [['field', definition.fields], ['event', definition.events]]) {
            for (const [name, item] of members(collection)) {
                if (kind === 'field' && (!item || !item.notifier)) continue;
                let rank;
                if (MPRESET.test(name)) rank = 0;
                else if ((WHEEL.test(name) || WHEEL.test(iface)) && BUTTON.test(name)) rank = 1;
                else if (INPUT_INTERFACE.test(iface) && BUTTON.test(name)) rank = 2;
                else continue;
                matches.push({ iface, name, kind, rank });
            }
        }
    }
    return matches.sort((a, b) => a.rank - b.rank ||
        a.iface.localeCompare(b.iface) || a.name.localeCompare(b.name)).slice(0, ITEM_LIMIT);
}

function catalogLines(romanian, filename = CATALOG) {
    let catalog;
    try { catalog = JSON.parse(fs.readFileSync(filename, 'utf8')); }
    catch (error) {
        const label = romanian ? 'Catalog inaccesibil' : 'Catalog unavailable';
        return [label + (error.code ? ': ' + error.code : '')];
    }
    if (!catalog || !catalog.interfaces) return [romanian ? 'Catalog nerecunoscut' : 'Unrecognized catalog'];
    const matches = inputCandidates(catalog);
    if (!matches.length) return [romanian ? 'Niciun semnal candidat' : 'No candidate inputs found'];
    const lines = [romanian ? 'Semnale declarate: ' + matches.length : 'Declared inputs: ' + matches.length];
    for (const item of matches) {
        const label = item.kind === 'event' ? 'EVENT' : 'FIELD';
        const text = label + ' ' + item.iface + '.' + item.name;
        for (let i = 0; i < text.length; i += LINE_LIMIT) lines.push(text.slice(i, i + LINE_LIMIT));
    }
    return lines;
}

module.exports = { inputCandidates, catalogLines };
