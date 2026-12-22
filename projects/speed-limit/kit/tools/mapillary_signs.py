#!/usr/bin/env python3
"""mapillary_signs.py <token file> <work folder> [seconds] - Romania's traffic signs as Mapillary detected them.

Needs requests and mapbox-vector-tile, and a Mapillary access token (MLY|...) somewhere in the token file; the token is
never printed or written. Run it again until it says "complete": it goes on where it stopped. The result is
<work folder>/mapillary.json: [value, lon, lat, last seen (ms), id, direction the sign faces (degrees)] for merge_signs.js.
"""
import json
import math
import os
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import mapbox_vector_tile
import requests

BOX = 20.2, 43.6, 29.8, 48.3
KEEP = re.compile(r'^regulatory--(yield|stop|no-overtaking|end-of-no-overtaking|end-of-prohibition|maximum-speed-limit)-')
TILES = 'https://tiles.mapillary.com/maps/vtp/'
LOCAL = threading.local()


def fetch(url, params, token):
    if not hasattr(LOCAL, 's'):
        LOCAL.s = requests.Session()
    for attempt in range(4):
        try:
            r = LOCAL.s.get(url, params=dict(params, access_token=token), timeout=60)
            if r.status_code == 200:
                return r.content
            if r.status_code in (204, 404):
                return b''
        except requests.RequestException:
            pass                                    # its text would hold the token
        time.sleep(1 + attempt * 2)
    return None


def tile_x(lon, z):
    return (lon + 180) / 360 * 2 ** z


def tile_y(lat, z):
    return (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2 ** z


def lines(g):
    if isinstance(g[0][0], (int, float)):
        yield g
    else:
        for part in g:
            yield from lines(part)


def coverage(token, z=9):
    """The z14 tiles any Mapillary sequence passes through."""
    w, s, e, n = BOX
    todo = [(x, y) for x in range(int(tile_x(w, z)), int(tile_x(e, z)) + 1) for y in range(int(tile_y(n, z)), int(tile_y(s, z)) + 1)]
    f, out = 2 ** (14 - z), set()
    for x, y in todo:
        raw = fetch(f'{TILES}mly1_public/2/{z}/{x}/{y}', {}, token)
        if raw is None:
            raise SystemExit('coverage tile not available, try again')
        layer = mapbox_vector_tile.decode(raw, default_options={'y_coord_down': True}).get('sequence') if raw else None
        for feature in layer['features'] if layer else []:
            c, ext = feature['geometry']['coordinates'], layer['extent']
            if not c or feature['geometry']['type'] == 'Point':
                continue
            for line in lines(c):
                for (ax, ay), (bx, by) in zip(line, line[1:]):
                    k = max(1, int(max(abs(bx - ax), abs(by - ay)) / (ext / f) * 2))
                    for i in range(k + 1):
                        out.add((int((x + (ax + (bx - ax) * i / k) / ext) * f), int((y + (ay + (by - ay) * i / k) / ext) * f)))
    return sorted(out)


def signs(tile, token):
    x, y = tile
    raw = fetch(f'{TILES}mly_map_feature_traffic_sign/2/14/{x}/{y}', {}, token)
    if raw is None:
        return None
    layer = mapbox_vector_tile.decode(raw, default_options={'y_coord_down': True}).get('traffic_sign') if raw else None
    out = []
    for feature in layer['features'] if layer else []:
        p, g, ext = feature['properties'], feature['geometry']['coordinates'], layer['extent']
        if not KEEP.search(p.get('value') or ''):
            continue
        while isinstance(g[0], (list, tuple)):
            g = g[0]
        if 0 <= g[0] < ext and 0 <= g[1] < ext:
            u, v = (x + g[0] / ext) / 2 ** 14, (y + g[1] / ext) / 2 ** 14
            lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * v))))
            out.append([p['value'], round(u * 360 - 180, 7), round(lat, 7), p.get('last_seen_at'), str(p['id'])])
    return out


def main():
    with open(sys.argv[1], encoding='utf-8-sig', errors='replace') as f:
        token = re.search(r'MLY\|[0-9]+\|[0-9A-Za-z]+', f.read()).group(0)
    work, limit = sys.argv[2], time.time() + float(sys.argv[3] if len(sys.argv) > 3 else 3600)
    cover, state = os.path.join(work, 'cover.json'), os.path.join(work, 'state.json')
    if not os.path.exists(cover):
        with open(cover, 'w') as f:
            json.dump(coverage(token), f)
    with open(cover) as f:
        tiles = [tuple(t) for t in json.load(f)]
    data = {'tiles': {}, 'dirs': {}}
    if os.path.exists(state):
        with open(state) as f:
            data = json.load(f)
    todo = [t for t in tiles if '%d/%d' % t not in data['tiles']]
    with ThreadPoolExecutor(48) as pool:
        for tile, found in zip(todo, pool.map(lambda t: signs(t, token) if time.time() < limit else None, todo)):
            if found is not None:
                data['tiles']['%d/%d' % tile] = found
    every = {s[4]: s for found in data['tiles'].values() for s in found}
    ids = [i for i in every if i not in data['dirs']]

    def directions(batch):
        if time.time() > limit:
            return None
        raw = fetch('https://graph.mapillary.com/', {'ids': ','.join(batch), 'fields': 'id,aligned_direction'}, token)
        return json.loads(raw) if raw else None

    with ThreadPoolExecutor(16) as pool:
        batches = [ids[i:i + 50] for i in range(0, len(ids), 50)]
        for batch, got in zip(batches, pool.map(directions, batches)):
            if got is not None:
                data['dirs'].update({i: (got.get(i) or {}).get('aligned_direction') for i in batch})
    with open(state, 'w') as f:
        json.dump(data, f)
    with open(os.path.join(work, 'mapillary.json'), 'w') as f:
        json.dump([s + [data['dirs'].get(i)] for i, s in every.items()], f)
    done = len(data['tiles']) == len(tiles) and all(i in data['dirs'] for i in every)
    print(len(data['tiles']), 'of', len(tiles), 'tiles,', len(every), 'signs,', len(data['dirs']), 'directions', '- complete' if done else '- run again')


if __name__ == '__main__':
    main()
