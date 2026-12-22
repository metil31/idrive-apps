'use strict';
/**
 * ahead.js - the next speed limit on the road ahead, from the offline pack. Node 8.
 *
 *   const a = new Ahead(pack, { defaults, fixes });   a.update(fix, road) -> { limit, metres } | null
 *
 * From the road piece the car is on (matcher.js result) it follows the road for up to RANGE metres: the same way, else
 * the one road that goes straight on. It stops where the road ahead is not clear (a fork, a T junction, a roundabout),
 * where the limit is variable, or where a different limit is only the road class's default: a limit is announced only
 * when the map has it tagged. The walk is kept per road piece; between pieces only the distance is worked out again.
 */
const { F, groundScale } = require('./limitpack');
const { limitOf, angDiff, bearing } = require('./matcher');
const { project } = require('./junctions');

const RANGE = 300, NEAREST = 15, STRAIGHT = 40, MAX_PIECES = 40;

function lengthOf(p) {
    let l = 0;
    for (let i = 2; i < p.length; i += 2) l += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    return l;
}
/** The points in the direction driven. */
function driven(p, dir) {
    if (dir > 0) return p;
    const out = [];
    for (let i = p.length - 2; i >= 0; i -= 2) out.push(p[i], p[i + 1]);
    return out;
}
const enterBearing = (p) => bearing(p[2] - p[0], p[3] - p[1]);
const exitBearing = (p) => bearing(p[p.length - 2] - p[p.length - 4], p[p.length - 1] - p[p.length - 3]);

class Ahead {
    constructor(pack, opts) {
        const o = opts || {};
        this.pack = pack;
        this.defaults = o.defaults;
        this.fixes = o.fixes || null;
        this.reset();
    }

    reset() { this.key = ''; this.found = null; this.seen = 0; this.last = 0; }

    _limit(P, dir) {
        const L = limitOf(P, dir, this.defaults), fx = this.fixes && this.fixes.get(P.way), own = fx && (dir > 0 ? fx.f : fx.b);
        return own ? { limit: own, inferred: false } : L;
    }

    /** The piece the road goes on with after a piece whose driven points are p, or null when that is not clear. */
    _next(P, p) {
        const ex = p[p.length - 2], ey = p[p.length - 1], out = exitBearing(p), options = [];
        const ids = this.pack.near(ex, ey, 2);
        for (const id of ids) {
            if (id === P.id) continue;
            const Q = this.pack.piece(id), q = this.pack.points(id, Q), n = q.length;
            const starts = Math.hypot(q[0] - ex, q[1] - ey) < 1, ends = Math.hypot(q[n - 2] - ex, q[n - 1] - ey) < 1;
            const dir = starts ? 1 : ends && !(Q.flags & F.ONEWAY) ? -1 : 0;
            if (!dir) continue;
            const pts = driven(q, dir);
            if (angDiff(out, enterBearing(pts)) <= STRAIGHT) options.push({ P: Q, dir, pts });
        }
        const same = options.filter((o) => o.P.way === P.way);
        if (same.length === 1) return same[0];
        if (options.length === 1) return options[0];
        // several roads go roughly straight on: only the one of this road's own class, never a slip road
        const like = options.filter((o) => o.P.cls === P.cls && !((o.P.flags ^ P.flags) & F.LINK));
        return like.length === 1 ? like[0] : null;
    }

    /** From the end of piece P: { limit, after (ground metres past the piece's end) } or null. */
    _walk(P, dir, base) {
        let pts = driven(this.pack.points(P.id, P), dir), at = P, after = 0;
        const gs = groundScale(pts[1]), visited = new Set([P.id]);
        for (let i = 0; i < MAX_PIECES && after <= RANGE; i++) {
            const n = this._next(at, pts);
            if (!n || visited.has(n.P.id) || (n.P.flags & F.ROUNDABOUT)) return null;
            visited.add(n.P.id);
            const L = this._limit(n.P, n.dir);
            if (!L.limit) return null;
            if (L.limit !== base) return L.inferred ? null : { limit: L.limit, after };
            after += lengthOf(n.pts) * gs;
            at = n.P; pts = n.pts;
        }
        return null;
    }

    update(fix, road) {
        if (!fix || !road || road.state !== 'match' || !road.dir || !road.limit || (road.flags & F.ROUNDABOUT)) { this.reset(); return null; }
        const key = road.piece + ':' + road.dir + ':' + road.limit;
        if (key !== this.key) {
            this.key = key;
            this.found = this._walk(this.pack.piece(road.piece), road.dir, road.limit);
        }
        if (!this.found) { this.seen = 0; return null; }
        // announced from its second position in a row: one stray match onto a side road shows nothing
        this.seen = this.last === this.found.limit ? this.seen + 1 : 1;
        this.last = this.found.limit;
        const p = this.pack.points(road.piece), at = project(p, fix.x, fix.y);
        const left = (road.dir > 0 ? at.length - at.along : at.along) * groundScale(fix.y);
        const metres = left + this.found.after;
        return this.seen >= 2 && metres <= RANGE && metres >= NEAREST ? { limit: this.found.limit, metres } : null;
    }
}

/** "300 m", in steps of 50 m, 10 m under 100. */
function metresText(m) { return (m >= 100 ? Math.round(m / 50) * 50 : Math.max(10, Math.round(m / 10) * 10)) + ' m'; }

module.exports = { Ahead, metresText, RANGE };
