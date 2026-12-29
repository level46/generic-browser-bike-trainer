"""Makes courses/sample.gpx: an invented loop over real hills in the south of Tuscany.

    python3 tools/sample.py        needs Pillow and a connection

The line follows no road and no recorded ride: it is a wavy circle, and the script tries a few hundred of them
and keeps the one with the gentlest hills. The heights come from the Terrain Tiles, the same ones the app draws.
"""
import io, math, os, random, urllib.request
from PIL import Image

Z, CENTRE, LENGTH = 13, (43.065, 11.64), 9000
tiles = {}

def tile(x, y):
    if (x, y) not in tiles:
        with urllib.request.urlopen(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png', timeout=30) as r:
            tiles[x, y] = Image.open(io.BytesIO(r.read())).convert('RGB').load()
    return tiles[x, y]

def pixel(px, py):
    r, g, b = tile(px // 256, py // 256)[px % 256, py % 256]
    return r * 256 + g + b / 256 - 32768

def height(lat, lon):
    n = 256 * 2 ** Z
    x = (lon + 180) / 360 * n - .5
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n - .5
    i, j = int(x), int(y); u, v = x - i, y - j
    return (pixel(i, j) * (1 - u) + pixel(i + 1, j) * u) * (1 - v) + (pixel(i, j + 1) * (1 - u) + pixel(i + 1, j + 1) * u) * v

def loop(rng):
    lat0, lon0 = CENTRE[0] + rng.uniform(-.025, .025), CENTRE[1] + rng.uniform(-.035, .035)
    waves = [(k, rng.uniform(0, .22) / (k - 1), rng.uniform(0, 2 * math.pi)) for k in (2, 3, 5)]
    n = LENGTH // 20
    pts = []
    for i in range(n + 1):
        a = 2 * math.pi * (i % n) / n
        r = LENGTH / 2 / math.pi * .93 * (1 + sum(h * math.cos(k * a + p) for k, h, p in waves))
        pts.append((lat0 + r * math.sin(a) / 111320, lon0 + r * math.cos(a) / 111320 / math.cos(math.radians(lat0))))
    ele = [height(*p) for p in pts]
    ele = [sum(ele[(i + d) % n] for d in range(-3, 4)) / 7 for i in range(n)]
    ele.append(ele[0])
    steep = max(abs(ele[(i + 5) % n] - ele[i]) for i in range(n)) / 100
    gain = sum(max(0, b - a) for a, b in zip(ele, ele[1:]))
    return steep, gain, pts, ele

rng = random.Random(1)
steep, gain, pts, ele = min((loop(rng) for _ in range(500)), key=lambda c: c[0] + (1 if c[1] < 90 else 0))
print(f'{gain:.0f} m of climbing, at most {steep * 100:.1f} % over 100 m, from {pts[0][0]:.4f}, {pts[0][1]:.4f}')
out = os.path.join(os.path.dirname(__file__), '..', 'courses', 'sample.gpx')
with open(out, 'w') as f:
    f.write('<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Generic Browser Bike Trainer" xmlns="http://www.topografix.com/GPX/1/1">\n<trk><name>Sample loop</name><trkseg>\n')
    for (la, lo), e in zip(pts, ele): f.write(f'<trkpt lat="{la:.6f}" lon="{lo:.6f}"><ele>{e:.1f}</ele></trkpt>\n')
    f.write('</trkseg></trk></gpx>\n')
