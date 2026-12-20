# Draws the Chain Pulse icon (red pulse line on a dark rounded square) as PNGs, no libraries needed.
import struct, zlib, math, os
BG, FG = (11, 13, 18), (255, 77, 77)
PTS = [(0.12, 0.55), (0.34, 0.55), (0.44, 0.28), (0.56, 0.78), (0.66, 0.45), (0.88, 0.45)]
def dist_seg(px, py, a, b):
    (ax, ay), (bx, by) = a, b
    dx, dy = bx - ax, by - ay
    t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)
def icon(n):
    r, w = 0.22, 0.085  # corner radius, line width (fractions of size)
    rows = []
    for y in range(n):
        row = bytearray([0])
        for x in range(n):
            u, v = (x + .5) / n, (y + .5) / n
            cx, cy = min(max(u, r), 1 - r), min(max(v, r), 1 - r)
            inside = math.hypot(u - cx, v - cy) <= r
            if not inside: row += bytes([0, 0, 0, 0]); continue
            d = min(dist_seg(u, v, PTS[i], PTS[i + 1]) for i in range(len(PTS) - 1))
            k = max(0, min(1, (w / 2 - d) * n + .5))  # anti-aliased line
            c = [round(BG[j] + (FG[j] - BG[j]) * k) for j in range(3)]
            row += bytes(c + [255])
        rows.append(bytes(row))
    raw = zlib.compress(b"".join(rows), 9)
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0)) + chunk(b"IDAT", raw) + chunk(b"IEND", b"")
os.makedirs("icons", exist_ok=True)
for n in (16, 32, 48, 128):
    open(f"icons/icon{n}.png", "wb").write(icon(n))
print("icons ok")
