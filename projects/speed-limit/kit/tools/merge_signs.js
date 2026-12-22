#!/usr/bin/env node
'use strict';
/**
 * merge_signs.js - priority signs and no-overtaking stretches for the compiled speed pack. Runs on the PC (Node 18+).
 *
 *   node --max-old-space-size=6000 merge_signs.js <romania.pack> <osm-junctions.js> <osm-extra.json> <mapillary.json> <outDir>
 *
 * osm-junctions.js: pack_junctions.py; osm-extra.json: osm_extra.py; mapillary.json: mapillary_signs.py. The pack, the
 * junctions and the extras come from the same OSM extract.
 *
 * Writes junctions-data.js: signs mapped in OSM, signs seen by Mapillary and, where neither has one, the give way sign
 * at the entry of a mapped roundabout. Where OSM and Mapillary disagree on the kind, the newer one wins.
 * Writes no-overtaking.pack: from each no-overtaking sign seen since 2022 along the road, up to an end sign, a junction
 * with a road of class "unclassified" or larger, a roundabout, or MAX_M; and the ways tagged overtaking=no in OSM.
 *   'SLNO', u16 version 1, u16 0, u32 count, then per stretch: u32 piece * 2 + (1 when driven against the piece),
 *   u16 from, u16 to (Web Mercator metres along the piece as stored), sorted by the first field.
 */
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '../../apps/speed_limit');
const { LimitPack, F, groundScale, merc } = require(path.join(APP, 'limitpack'));
const { angDiff, bearing } = require(path.join(APP, 'matcher'));
const { project } = require(path.join(APP, 'junctions'));
const { Ahead } = require(path.join(APP, 'ahead'));

const SINCE = Date.UTC(2022, 0, 1), NEAR = 16, FACING = 35, SAME = 45, MAX_M = 1500, JUNCTION_AHEAD = 120;

const [packFile, osmFile, extraFile, mlyFile, outDir] = process.argv.slice(2);
const pack = LimitPack.open(packFile);
const osm = require(path.resolve(osmFile)), extra = JSON.parse(fs.readFileSync(extraFile)), mly = JSON.parse(fs.readFileSync(mlyFile));
if (osm.date !== pack.meta.data) throw new Error('the junctions and the pack are from different extracts');

/* ---------- the road graph: arms at every vertex, for roads and for larger roads ---------- */
const vkey = (x, y) => Math.round(x * 10) * 1e9 + Math.round(y * 10);
const arms = new Map();             // vertex -> larger roads' arms * 256 + all arms
const ringAt = new Set(), rings = new Set(extra.ring), wayPieces = new Map(), geo = new Array(pack.count);
for (let id = 0; id < pack.count; id++) {
    const P = pack.piece(id), p = pack.points(id, P);
    if (rings.has(P.way)) for (let i = 0; i < p.length; i += 2) ringAt.add(vkey(p[i], p[i + 1]));
    if (extra.overtaking[P.way]) { if (!wayPieces.has(P.way)) wayPieces.set(P.way, []); wayPieces.get(P.way).push(id); }
    if (P.cls > 7) continue;
    for (let i = 0; i < p.length; i += 2) {
        const n = i === 0 || i === p.length - 2 ? 1 : 2, k = vkey(p[i], p[i + 1]);
        arms.set(k, (arms.get(k) || 0) + n * (P.cls <= 5 ? 257 : 1));
    }
}
const larger = (x, y) => (arms.get(vkey(x, y)) || 0) >> 8 >= 3;
const any = (x, y) => ((arms.get(vkey(x, y)) || 0) & 255) >= 3;
const ahead = new Ahead(pack, {});
const driven = (p, dir) => { if (dir > 0) return p; const o = []; for (let i = p.length - 2; i >= 0; i -= 2) o.push(p[i], p[i + 1]); return o; };
const lengthOf = (p) => { let l = 0; for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); return l; };

/* ---------- a sign on its road: the one it stands on the right of, facing the traffic ---------- */
function place(lat, lon, facing, wants) {
    const [x, y] = merc(lat, lon), gs = groundScale(y), found = [];
    for (const id of pack.near(x, y, NEAR / gs)) {
        const P = pack.piece(id);
        if ((P.flags & F.ROUNDABOUT) || !wants(P)) continue;
        const p = pack.points(id, P);
        let b = null;
        for (let i = 2; i < p.length; i += 2) {
            const dx = p[i] - p[i - 2], dy = p[i + 1] - p[i - 1], l = Math.hypot(dx, dy);
            if (!l) continue;
            const u = Math.max(0, Math.min(1, ((x - p[i - 2]) * dx + (y - p[i - 1]) * dy) / (l * l)));
            const px = p[i - 2] + dx * u, py = p[i - 1] + dy * u, ex = x - px, ey = y - py, d = Math.hypot(ex, ey) * gs;
            if (!b || d < b.d) b = { d, px, py, brg: bearing(dx, dy), right: (ex * dy - ey * dx) / l * gs };
        }
        if (!b || b.d > NEAR) continue;
        for (const dir of P.flags & F.ONEWAY ? [1] : [1, -1]) {
            const heading = dir > 0 ? b.brg : (b.brg + 180) % 360;
            if (b.right * dir > -3 && angDiff((facing - heading + 720) % 360, 180) <= FACING) found.push({ P, id, dir, d: b.d, x: b.px, y: b.py });
        }
    }
    return found.sort((a, b) => a.d - b.d);
}

/* ---------- give way and STOP ---------- */
/** A sign for the side road seen from the main one: every other road at this junction is two classes smaller or more. */
function onlySmaller(P, x, y) {
    if (P.cls > 4 || (P.flags & F.LINK)) return false;
    const k = vkey(x, y);
    let best = 99;
    for (const id of pack.near(x, y, 2)) {
        const Q = pack.piece(id), q = pack.points(id, Q);
        if (Q.way === P.way) continue;
        for (let i = 0; i < q.length; i += 2) if (vkey(q[i], q[i + 1]) === k) { best = Math.min(best, Q.cls); break; }
    }
    return best >= P.cls + 2;
}
/** The next junction in the direction driven: 'ok', 'smaller' (onlySmaller) or 'none' within JUNCTION_AHEAD metres. */
function junctionAhead(s) {
    let P = s.P, dir = s.dir, pts = driven(pack.points(P.id, P), dir), gs = groundScale(s.y);
    let from = project(pts, s.x, s.y).along * gs, gone = -from;
    for (let n = 0; n < 6; n++) {
        for (let i = 2; i < pts.length; i += 2) {
            gone += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]) * gs;
            if (gone > JUNCTION_AHEAD) return 'none';
            if (gone >= -5 && any(pts[i], pts[i + 1])) return onlySmaller(P, pts[i], pts[i + 1]) ? 'smaller' : 'ok';
        }
        const next = ahead._next(P, pts);
        if (!next) return gone >= -5 ? 'ok' : 'none';
        P = next.P; pts = next.pts;
    }
    return 'none';
}
/** Points in 100 m squares, and whether one is within r of x, y. */
function squares(points) {
    const m = new Map();
    points.forEach((s) => { const k = Math.floor(s[0] / 100) + ':' + Math.floor(s[1] / 100); if (!m.has(k)) m.set(k, []); m.get(k).push(s); });
    return m;
}
function within(m, x, y, r) {
    const cx = Math.floor(x / 100), cy = Math.floor(y / 100);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const s of m.get((cx + i) + ':' + (cy + j)) || []) if (Math.hypot(s[0] - x, s[1] - y) < r) return true;
    return false;
}
const lightsAt = squares(extra.signals), rails = squares(extra.crossings);
const stamps = new Map(extra.stamps.map((s) => [Math.round(s[0]) + ':' + Math.round(s[1]), Date.parse(s[2])]));
const stats = { osm: osm.signs.length, confirmed: 0, changed: 0, mapillary: 0, roundabouts: 0, unplaced: 0, noJunction: 0, smaller: 0, opposite: 0, railway: 0 };
const byRoad = new Map();
const list = (way, dir) => { const k = way + ':' + dir; if (!byRoad.has(k)) byRoad.set(k, []); return byRoad.get(k); };
osm.signs.forEach((s) => list(s[0], s[1]).push({ way: s[0], dir: s[1], kind: s[2], x: s[3], y: s[4], at: stamps.get(Math.round(s[3]) + ':' + Math.round(s[4])) || 0, osm: true }));
mly.filter((m) => /^regulatory--(yield|stop)--/.test(m[0]) && m[5] != null).sort((a, b) => b[3] - a[3]).forEach((m) => {
    const kind = /yield/.test(m[0]) ? 'yield' : 'stop';
    const found = place(m[2], m[1], m[5], (P) => P.cls > 0 || (P.flags & F.LINK));
    const s = found.find((o) => o.P.flags & F.LINK) || found[0];
    if (!s) { stats.unplaced++; return; }
    const gs = groundScale(s.y), L = list(s.P.way, s.dir), old = L.find((o) => Math.hypot(o.x - s.x, o.y - s.y) * gs < SAME);
    if (old) {
        if (old.osm && !old.seen) {
            old.seen = true;
            if (old.kind === kind) stats.confirmed++; else if (m[3] > old.at) { old.kind = kind; stats.changed++; }
        }
        return;
    }
    // the other direction already has a mapped sign right here: most likely that one, its facing misjudged
    if (list(s.P.way, -s.dir).some((o) => o.osm && Math.hypot(o.x - s.x, o.y - s.y) * gs < 15)) { stats.opposite++; return; }
    if (kind === 'stop' && within(rails, s.x, s.y, 40 / gs)) stats.railway++; else {
        const j = junctionAhead(s);
        if (j !== 'ok') { stats[j === 'none' ? 'noJunction' : 'smaller']++; return; }
    }
    L.push({ way: s.P.way, dir: s.dir, kind, x: s.x, y: s.y, at: m[3] });
    stats.mapillary++;
});

// the entries of roundabouts: a road that ends on the ring in the direction driven
const grid = new Map(), cell = (x, y) => Math.floor(x / 100) + ':' + Math.floor(y / 100);
byRoad.forEach((L) => L.forEach((s) => { const k = cell(s.x, s.y); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(s); }));
let entries = 0, covered = 0, lights = 0;
for (let id = 0; id < pack.count; id++) {
    const P = pack.piece(id);
    if ((P.flags & F.ROUNDABOUT) || P.cls > 7) continue;
    const base = pack.points(id, P);
    for (const dir of P.flags & F.ONEWAY ? [1] : [1, -1]) {
        const p = driven(base, dir), ex = p[p.length - 2], ey = p[p.length - 1], gs = groundScale(ey);
        if (!ringAt.has(vkey(ex, ey))) continue;
        entries++;
        if (within(lightsAt, ex, ey, 40 / gs)) { lights++; continue; }
        const b = bearing(ex - p[p.length - 4], ey - p[p.length - 3]);
        let has = (byRoad.get(P.way + ':' + dir) || []).some((s) => Math.hypot(s.x - ex, s.y - ey) * gs < 70);
        // on the way before a short last one: a sign near the entry, on a road that leads into this one
        if (!has && lengthOf(p) * gs < 60) for (let i = -1; i <= 1 && !has; i++) for (let j = -1; j <= 1 && !has; j++) {
            has = (grid.get((Math.floor(ex / 100) + i) + ':' + (Math.floor(ey / 100) + j)) || []).some((s) => {
                const d = Math.hypot(s.x - ex, s.y - ey) * gs;
                return d < 70 && s.way !== P.way && angDiff(bearing(ex - s.x, ey - s.y), b) < 30 && d > lengthOf(p) * gs - 3;
            });
        }
        if (has) { covered++; continue; }
        // a few metres before the ring, on the road's line
        let left = Math.min(4 / gs, lengthOf(p) / 2), i = p.length - 2;
        for (; i > 2; i -= 2) { const l = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); if (l >= left) break; left -= l; }
        const l = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]) || 1, u = Math.min(1, left / l);
        list(P.way, dir).push({ way: P.way, dir, kind: 'yield', x: p[i] + (p[i - 2] - p[i]) * u, y: p[i + 1] + (p[i - 1] - p[i + 1]) * u, ring: true });
        stats.roundabouts++;
    }
}
const r1 = (v) => Math.round(v * 10) / 10;
const signs = [];
byRoad.forEach((L) => L.forEach((s) => signs.push([s.way, s.dir, s.kind, r1(s.x), r1(s.y)])));
signs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[3] - b[3] || a[4] - b[4]);
fs.writeFileSync(path.join(outDir, 'junctions-data.js'), "'use strict';\n\n// Generated by kit/tools/merge_signs.js. See NOTICE.\nmodule.exports = {\n    date: " +
    JSON.stringify(osm.date) + ',\n    source: "https://download.geofabrik.de/europe/romania.html",\n    signs: [\n' +
    signs.map((s) => '        ' + JSON.stringify(s) + ',\n').join('') + '    ]\n};\n');
console.log('priority', Object.assign(stats, { entries, covered, lights, total: signs.length, yield: signs.filter((s) => s[2] === 'yield').length }));

/* ---------- no overtaking ---------- */
const carRoad = (P) => P.cls <= 6;
const ends = new Map();             // piece:dir -> [along in the direction driven]
let endCount = 0;
mly.filter((m) => /^regulatory--(end-of-no-overtaking--|end-of-prohibition--)/.test(m[0]) && m[5] != null).forEach((m) => {
    const s = place(m[2], m[1], m[5], carRoad)[0];
    if (!s) return;
    const k = s.id + ':' + s.dir;
    if (!ends.has(k)) ends.set(k, []);
    ends.get(k).push(project(driven(pack.points(s.id), s.dir), s.x, s.y).along); endCount++;
});
const zones = [], why = { end: 0, junction: 0, roundabout: 0, unclear: 0, max: 0 }, lengths = [];
let starts = 0;
mly.filter((m) => /^regulatory--no-overtaking--/.test(m[0]) && m[5] != null && m[3] >= SINCE).forEach((m) => {
    const found = place(m[2], m[1], m[5], carRoad), s = found.find((o) => !(o.P.flags & F.LINK)) || found[0];
    if (!s) return;
    starts++;
    let P = s.P, dir = s.dir, pts = driven(pack.points(P.id, P), dir), from = project(pts, s.x, s.y).along, total = 0, reason = '';
    const gs = groundScale(s.y), seen = new Set();
    while (!reason) {
        const len = lengthOf(pts);
        let to = Math.min(len, from + (MAX_M - total) / gs);
        if (to < len) reason = 'max';
        for (const e of ends.get(P.id + ':' + dir) || []) if (e > from + 5 / gs && e < to) { to = e; reason = 'end'; }
        let at = 0;
        for (let i = 2; i < pts.length; i += 2) {
            at += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
            // a junction the sign stands just before does not end it: the sign is for the road after it
            if (at >= to + 0.01) break;
            if (total + (at - from) * gs > 15 && larger(pts[i], pts[i + 1])) { to = at; reason = 'junction'; break; }
        }
        if (to > from) {
            const whole = lengthOf(pts);
            zones.push([P.id * 2 + (dir > 0 ? 0 : 1), dir > 0 ? from : whole - to, dir > 0 ? to : whole - from]);
            total += (to - from) * gs;
        }
        if (reason) break;
        seen.add(P.id);
        const next = ahead._next(P, pts);
        if (!next || seen.has(next.P.id)) { reason = 'unclear'; break; }
        if (next.P.flags & F.ROUNDABOUT) { reason = 'roundabout'; break; }
        P = next.P; dir = next.dir; pts = next.pts; from = 0;
    }
    why[reason]++; lengths.push([total, reason]);
});
Object.keys(extra.overtaking).forEach((way) => (wayPieces.get(Number(way)) || []).forEach((id) => {
    const P = pack.piece(id), len = lengthOf(pack.points(id, P)), [f, b] = extra.overtaking[way];
    if (f) zones.push([id * 2, 0, len]);
    if (b && !(P.flags & F.ONEWAY)) zones.push([id * 2 + 1, 0, len]);
}));
zones.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const merged = [];
for (const z of zones) {
    const last = merged[merged.length - 1];
    if (last && last[0] === z[0] && z[1] <= last[2] + 1) last[2] = Math.max(last[2], z[2]); else merged.push(z.slice());
}
const out = Buffer.alloc(12 + merged.length * 8);
out.write('SLNO', 0, 'latin1'); out.writeUInt16LE(1, 4); out.writeUInt32LE(merged.length, 8);
merged.forEach((z, i) => { out.writeUInt32LE(z[0], 12 + i * 8); out.writeUInt16LE(Math.min(65535, Math.floor(z[1])), 16 + i * 8); out.writeUInt16LE(Math.min(65535, Math.ceil(z[2])), 18 + i * 8); });
fs.writeFileSync(path.join(outDir, 'no-overtaking.pack'), out);
let km = 0;
merged.forEach((z) => { km += (z[2] - z[1]) * groundScale(pack.piece(z[0] >> 1).y0 / 10) / 1000; });
const q = (r) => { const a = lengths.filter((l) => l[1] === r).map((l) => l[0]).sort((x, y) => x - y); return a.length ? [0.1, 0.5, 0.9].map((u) => Math.round(a[Math.floor(a.length * u)])) : []; };
console.log('no overtaking', { signs: starts, endSigns: endCount, stretches: merged.length, km: Math.round(km), bytes: out.length, why, metres: { end: q('end'), junction: q('junction'), unclear: q('unclear') } });
