"""Necklines and collars shared by every skinned garment (P12-T18, T20).

The fit pushes each vertex clear of the body on its own. Over the shoulders that moved the neck
edge up through the collar standing on it, so collars looked torn and rolled necklines had
spikes. A builder therefore *remembers* its neck rings here, and ``fit_kwargs`` sets them again
after the fit. ``line`` gives a neckline an inside, so nobody sees through it to the far shoulder.

All rings have 16 points, 0 at the person's left (+X), 4 at the back, 12 in front.
"""

from __future__ import annotations

import math
from typing import Callable

import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

N = 16
FRONT = 12
CLEAR = 0.003  # folded collar above its own garment
REST = 0.0015  # and the least it may come down to while its edge settles
SKIN_CLEAR = 0.007  # lining above the skin, enough for every body shape

_refs: dict[int, tuple[bmesh.types.BMesh, dict]] = {}


def remember(bm: bmesh.types.BMesh, **ref) -> None:
    """``top`` (neck edge), then ``rim`` (+ ``rim_out``, ``rim_up``) or ``stand`` + ``flap`` + ``point``
    (extra drop of the two collar points), ``edge`` + ``lining`` from ``line``; ``even=False`` keeps ``top``."""
    known = _refs.setdefault(id(bm), (bm, {}))[1]
    known.update(ref)


def line(bm: bmesh.types.BMesh, new_vert: Callable, quad: Callable, edge: list, skip=()) -> None:
    """Inner band from the upper ``edge`` of a neckline towards the neck."""
    lining = [new_vert(v.co.copy()) for v in edge]
    for c in range(N):
        if c not in skip:
            c2 = (c + 1) % N
            quad((edge[c], edge[c2], lining[c2], lining[c]))
    remember(bm, edge=edge, lining=lining)
    _place_lining(edge, lining)


def fit_kwargs(bm: bmesh.types.BMesh, kwargs: dict, body_bvh: BVHTree) -> dict:
    """``kwargs`` for ``fit.fit_free_mesh`` with the remembered neckline set after the push."""
    _bm, ref = _refs.pop(id(bm), (None, None))
    if not ref:
        return kwargs
    before = kwargs.get("post_push_fn")

    def after(fitted: bmesh.types.BMesh) -> None:
        if before is not None:
            before(fitted)
        _settle(fitted, ref, body_bvh)

    return {**kwargs, "post_push_fn": after}


def _outward(ring: list) -> list[Vector]:
    alive = [v.co for v in ring if v.is_valid]
    centre = sum(alive, Vector()) / len(alive)
    out = []
    for v in ring:
        d = Vector((v.co.x - centre.x, v.co.y - centre.y, 0.0)) if v.is_valid else Vector()
        out.append(d.normalized() if d.length > 1e-6 else Vector((0.0, -1.0, 0.0)))
    return out


def _place_lining(edge: list, lining: list, body_bvh: BVHTree | None = None) -> None:
    for e, v, o in zip(edge, lining, _outward(edge), strict=True):
        if not (e.is_valid and v.is_valid):
            continue
        v.co = e.co - o * 0.012 - Vector((0.0, 0.0, 0.012))
        if body_bvh is not None:
            loc, n, _i, _d = body_bvh.find_nearest(v.co)
            if loc is not None and (v.co - loc).dot(n) < SKIN_CLEAR:
                v.co = loc + n * SKIN_CLEAR


def _settle(bm: bmesh.types.BMesh, ref: dict, body_bvh: BVHTree) -> None:
    top = ref["top"]
    if ref.get("even", True):
        # Even out the edge round the back and sides (the front keeps its neckline).
        for _ in range(3):
            z = [v.co.z for v in top]
            for c, v in enumerate(top):
                if abs(((c - FRONT + N / 2) % N) - N / 2) > 2.5:
                    v.co.z = max(z[c], 0.5 * (z[c - 1] + z[(c + 1) % N]))
    out = _outward(top)

    if "rim" in ref:
        for t, r, o in zip(top, ref["rim"], out, strict=True):
            if r.is_valid:
                r.co = t.co + o * ref.get("rim_out", -0.002) + Vector((0.0, 0.0, ref.get("rim_up", 0.010)))
    elif "stand" in ref:
        _settle_folded(bm, ref, out)
    if "lining" in ref:
        _place_lining(ref["edge"], ref["lining"], body_bvh)


def _settle_folded(bm: bmesh.types.BMesh, ref: dict, out: list[Vector]) -> None:
    top, stand, flap = ref["top"], ref["stand"], ref["flap"]
    # The flap is open in front: a point without faces is gone by now.
    collar = {v for v in (*stand, *flap, *ref.get("lining", ())) if v.is_valid}
    bm.verts.index_update()
    cloth = BVHTree.FromPolygons(
        [v.co.copy() for v in bm.verts],
        [[v.index for v in f.verts] for f in bm.faces if not collar.intersection(f.verts)],
    )

    def lack(p: Vector) -> Vector:
        loc, n, _i, _d = cloth.find_nearest(p)
        if loc is None:
            return Vector()
        if n.dot(Vector((loc.x, loc.y, 0.1))) < 0.0:
            n = -n
        return n * max(0.0, CLEAR - (p - loc).dot(n))

    for c, (t, s, f, o) in enumerate(zip(top, stand, flap, out, strict=True)):
        front = max(0.0, -math.sin(2.0 * math.pi * c / N))
        at = t.co + o * 0.004 + Vector((0.0, 0.0, 0.014 if front < 0.3 else 0.010))
        if s.is_valid:
            s.co = at
        if f.is_valid:
            drop = 0.020 + (ref.get("point", 0.018) if c in (11, 13) else 0.0)
            f.co = at + o * 0.013 - Vector((0.0, 0.0, drop))
    # Clear the cloth over the whole flap: ``t`` along the neck, ``u`` from the stand to the edge.
    for _ in range(10):
        for c, f in enumerate(flap):
            c2 = (c + 1) % N
            g, a, b = flap[c2], stand[c], stand[c2]
            if not (f.is_valid and g.is_valid and a.is_valid and b.is_valid):
                continue
            for t in (0.0, 0.25, 0.5, 0.75, 1.0):
                for u in (0.35, 0.7, 1.0):
                    p = a.co.lerp(b.co, t).lerp(f.co.lerp(g.co, t), u)
                    d = lack(p) / (u * ((1.0 - t) ** 2 + t**2))
                    f.co += d * (1.0 - t)
                    g.co += d * t
    # That only pushes outwards. Round the back and sides let the edge sink again until it just clears,
    # or whatever is worn underneath shows behind the collar.
    def touches(c: int) -> bool:
        f = flap[c]
        for n in ((c - 1) % N, (c + 1) % N):
            g, a, b = flap[n], stand[c], stand[n]
            if not (g.is_valid and a.is_valid and b.is_valid):
                continue
            for t in (0.0, 0.25, 0.5, 0.75):
                for u in (0.35, 0.7, 1.0):
                    p = a.co.lerp(b.co, t).lerp(f.co.lerp(g.co, t), u)
                    if lack(p).length > CLEAR - REST:
                        return True
        return False

    for _ in range(20):
        for c, f in enumerate(flap):
            if f.is_valid and not FRONT - 2 <= c <= FRONT + 2:
                f.co.z -= 0.001
                if touches(c):
                    f.co.z += 0.001
