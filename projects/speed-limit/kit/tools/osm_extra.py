#!/usr/bin/env python3
"""osm_extra.py <extract.osm.pbf> <out.json> - what merge_signs.js needs from OSM besides the packs. Needs osmium.

Roundabout ways, traffic signals, level crossings, the dates of mapped signs and the ways tagged overtaking=no.
"""
import json
import math
import sys

import osmium

R = 6378137
ring, overtaking, rail, signals, stamps = [], {}, [], [], []


def merc(n):
    lat, lon = math.radians(n.location.lat), math.radians(n.location.lon)
    return round(R * lon, 1), round(R * math.log(math.tan(math.pi / 4 + lat / 2)), 1)


class Extra(osmium.SimpleHandler):
    def node(self, n):
        t = n.tags
        if t.get('highway') == 'traffic_signals' or t.get('crossing') == 'traffic_signals':
            signals.append(merc(n))
        if t.get('railway') in ('level_crossing', 'tram_level_crossing'):
            rail.append(merc(n))
        if t.get('highway') in ('give_way', 'stop') or 'traffic_sign' in t:
            stamps.append([*merc(n), n.timestamp.strftime('%Y-%m-%d')])

    def way(self, w):
        t = w.tags
        if 'highway' not in t:
            return
        if t.get('junction') == 'roundabout':
            ring.append(w.id)
        # overtaking=forward: allowed only along the way, so forbidden against it
        o = t.get('overtaking')
        along = o in ('no', 'backward') or t.get('overtaking:forward') == 'no'
        against = o in ('no', 'forward') or t.get('overtaking:backward') == 'no'
        if along or against:
            overtaking[w.id] = [int(along), int(against)]


Extra().apply_file(sys.argv[1])
with open(sys.argv[2], 'w') as out:
    json.dump({'ring': ring, 'signals': signals, 'crossings': rail, 'stamps': stamps, 'overtaking': overtaking}, out)
print(len(ring), 'roundabout ways,', len(signals), 'signals,', len(rail), 'level crossings,', len(overtaking), 'overtaking ways')
