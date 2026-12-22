'use strict';
/**
 * no-overtaking.js - whether overtaking is forbidden where the car is, from no-overtaking.pack (kit/tools/merge_signs.js).
 * Node 8.
 *
 *   const n = new NoOvertaking(NoOvertaking.read(file));   n.update(pack, fix, road) -> true | false
 *
 * The file has the stretches worked out beforehand, per road piece and direction, so a position costs one search. It is
 * shown from the second position in a row inside a stretch, and goes at once outside one.
 */
const fs = require('fs');
const { project } = require('./junctions');

class NoOvertaking {
    constructor(data) {
        if (data.toString('latin1', 0, 4) !== 'SLNO' || data.readUInt16LE(4) !== 1) throw new Error('not a no-overtaking file');
        this.data = data;
        this.count = Math.min(data.readUInt32LE(8), Math.floor((data.length - 12) / 8));
        this.seen = 0;
    }

    static read(file) { return fs.readFileSync(file); }

    /** Is the point `along` a piece (Web Mercator metres, as stored) inside a stretch for this direction? */
    has(piece, dir, along) {
        const key = piece * 2 + (dir > 0 ? 0 : 1), d = this.data;
        let lo = 0, hi = this.count;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (d.readUInt32LE(12 + mid * 8) < key) lo = mid + 1; else hi = mid; }
        for (; lo < this.count && d.readUInt32LE(12 + lo * 8) === key; lo++) {
            if (along >= d.readUInt16LE(16 + lo * 8) && along <= d.readUInt16LE(18 + lo * 8)) return true;
        }
        return false;
    }

    /** pack: the open speed pack, for the piece's points. */
    update(pack, fix, road) {
        const on = !!fix && !!road && road.state === 'match' && !!road.dir && road.piece >= 0 &&
            this.has(road.piece, road.dir, project(pack.points(road.piece), fix.x, fix.y).along);
        this.seen = on ? this.seen + 1 : 0;
        return this.seen >= 2;
    }
}

module.exports = { NoOvertaking };
