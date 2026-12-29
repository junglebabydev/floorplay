"""Works out the light in a home once, so the app can show it in near-photo quality while people walk around.

    python nearphoto.py HOME.json OUT.bin ASSETS [quality]

HOME.json is what src/three/bakescene.ts makes. ASSETS is the folder made by prepare.py. The output is one file that
src/three/nearphoto.ts opens: the home with its light saved, and a small panorama per room for reflections.
Quality is 1 for real use. Lower values are quick and grainy, for trying things out.

Coordinates: the home has Y up, Blender has Z up, so (x, y, z) here becomes (x, -z, y).
"""
import base64
import ctypes
import glob
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import time

import bpy  # first: it brings bmesh and mathutils
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from PIL import Image
from scipy import ndimage

HERE = os.path.dirname(os.path.abspath(__file__))
TEXTURES = os.path.join(HERE, "textures")
OUTSIDE = os.path.join(HERE, "..", "public", "nearphoto", "outside.jpg")
LIGHT_MAX, PROBE_MAX = 4.0, 16.0  # what white means in the saved pictures; the app uses the same numbers
TEXEL = 0.009  # metres of wall per point of the light picture
PAD = 3
started = time.time()


def log(*words):
    print("LOG", round(time.time() - started), *words, flush=True)


# Percentages based on a measured sample run, adjusted for heavier furniture models.
SPANS = {"build": (0, 2), "walls": (2, 65), "furniture": (67, 18), "rooms": (85, 13), "save": (98, 2)}


def step(name, done, total):
    before, weight = SPANS[name]
    print("STEP", name, done, total, (before + weight * done / total) / 100, flush=True)


class BadHome(ValueError):
    """The description of the home cannot be used."""


# ---------- Reading the home ----------


def number(v, lo, hi):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise BadHome("not a number")
    return min(hi, max(lo, float(v)))


def hexcolor(v):
    v = str(v or "").lstrip("#")
    if len(v) != 6 or any(c not in "0123456789abcdefABCDEF" for c in v):
        v = "cccccc"
    return np.array([int(v[i : i + 2], 16) / 255 for i in (0, 2, 4)])


def points(v):
    a = np.asarray(v, dtype=np.float64)
    if a.ndim != 1 or len(a) % 9 or not np.isfinite(a).all():
        raise BadHome("not triangles")
    a = np.clip(a, -5e6, 5e6).reshape(-1, 3) / 1e4
    return np.stack([a[:, 0], -a[:, 2], a[:, 1]], 1).astype(np.float32)


def check(home):
    if home.get("version") != 1 or not 0 < len(home["floors"]) <= 6 or len(home["meshes"]) > 6000 or len(home["items"]) > 600:
        raise BadHome("not a home")
    if sum(len(m["pos"]) for m in home["meshes"]) + sum(len(s["pos"]) for i in home["items"] for s in i["shape"]) > 30_000_000:
        raise BadHome("too big")


# ---------- Materials ----------


def linear(c):
    return [float(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in c]


def material(name, color=None, rough=0.6, metal=0.0, image=None, normal=None, strength=1.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    b = nodes["Principled BSDF"]
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if color is not None:
        b.inputs["Base Color"].default_value = (*linear(color), 1)
    if image:
        t = nodes.new("ShaderNodeTexImage")
        t.image = image
        links.new(t.outputs[0], b.inputs["Base Color"])
    if normal:
        t = nodes.new("ShaderNodeTexImage")
        t.image = bpy.data.images.load(normal, check_existing=True)
        t.image.colorspace_settings.name = "Non-Color"
        n = nodes.new("ShaderNodeNormalMap")
        n.inputs[0].default_value = strength
        links.new(t.outputs[0], n.inputs["Color"])
        links.new(n.outputs[0], b.inputs["Normal"])
    return m


def picture(name, a):
    """An sRGB picture from an array, top row first."""
    h, w = a.shape[:2]
    im = bpy.data.images.new(name, w, h, alpha=False)
    px = np.ones((h, w, 4), np.float32)
    px[..., :3] = np.clip(a[::-1], 0, 1)
    im.pixels.foreach_set(px.ravel())
    im.pack()
    return im


# finish: (metres per picture, how much of the picture's own pattern to keep, roughness, strength of its bumps)
FLOORS = {"marble": (2.4, 0.55, 0.13, 0.15), "parquet": (2.0, 0.8, 0.32, 0.35), "wood": (2.0, 0.8, 0.34, 0.3), "deck": (1.6, 0.7, 0.6, 0.6), "tile": (1.2, 1, 0.28, 0), "carpet": (0.8, 1, 0.97, 0), "concrete": (3.0, 1, 0.55, 0)}


def floor_material(finish, color):
    c = hexcolor(color)
    key = "floor_%s_%s" % (finish, "".join("%02x" % round(v * 255) for v in c))
    if finish not in FLOORS:
        return material("floor_plain_" + key[-6:], c, 0.5), 1.0
    size, keep, rough, bumps = FLOORS[finish]
    if not bpy.data.materials.get(key):
        a = np.asarray(Image.open(os.path.join(TEXTURES, finish + ".jpg")).convert("RGB"), np.float32) / 255
        grey = a.mean(2, keepdims=True)
        a = grey + (a - grey) * 0.6
        a = c + (a - a.reshape(-1, 3).mean(0)) * keep
        bump = os.path.join(TEXTURES, finish + "-normal.jpg")
        material(key, None, rough, 0, picture(key, a), bump if bumps else None, bumps)
    return bpy.data.materials[key], size


# ---------- Shapes ----------


def triangles(name, parts):
    """One object from [(points, material)]."""
    mats, index = [], []
    for pos, m in parts:
        if m not in mats:
            mats.append(m)
        index += [mats.index(m)] * (len(pos) // 3)
    all_points = np.concatenate([p for p, _ in parts])
    me = bpy.data.meshes.new(name)
    me.from_pydata(all_points.tolist(), [], np.arange(len(all_points)).reshape(-1, 3).tolist())
    for m in mats:
        me.materials.append(m)
    me.polygons.foreach_set("material_index", index)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def weld(o, smooth=None):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bm.to_mesh(o.data)
    bm.free()
    if smooth is not None:
        o.data.shade_smooth()
        o.data.set_sharp_from_angle(angle=smooth)


def corners(me):
    """The points of every corner of every face, and the face each belongs to. Faces must be triangles."""
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    vi = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get("vertex_index", vi)
    nor = np.empty(len(me.polygons) * 3, np.float32)
    me.polygons.foreach_get("normal", nor)
    return co.reshape(-1, 3)[vi].reshape(-1, 3, 3), nor.reshape(-1, 3)


def triangulate(o, delete=None):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    gone = [f for f in bm.faces if f.calc_area() < 1e-8 or (delete and delete(f))]
    bmesh.ops.delete(bm, geom=gone, context="FACES")
    bm.to_mesh(o.data)
    bm.free()


def box_uv(o, metres=None):
    """Picture coordinates straight from the place in the home, so patterns run on from one face to the next."""
    me = o.data
    tri, nor = corners(me)
    mi = np.empty(len(me.polygons), np.int32)
    me.polygons.foreach_get("material_index", mi)
    size = np.array(metres or [1.0] * max(1, len(me.materials)), np.float32)[mi][:, None]
    flat = np.abs(nor[:, 2]) > 0.7
    along_x = np.abs(nor[:, 1]) > np.abs(nor[:, 0])
    out = np.empty((len(tri), 3, 2), np.float32)
    out[..., 0] = np.where((flat | along_x)[:, None], tri[..., 0], tri[..., 1]) / size
    out[..., 1] = np.where(flat[:, None], tri[..., 1], tri[..., 2]) / size
    layer = me.uv_layers.get("UVMap") or me.uv_layers.new(name="UVMap")
    layer.data.foreach_set("uv", out.ravel())


# ---------- Light picture layout ----------


def lay_out(o):
    """
    Gives every flat stretch of wall, floor or ceiling one piece of the light picture, also when it is made of many
    parts. Light then runs on across the joins, with no lines. Returns the picture's size, the pieces, and where each
    lies in the home: its corner, the steps to the next point both ways, and the way it faces.
    """
    me = o.data
    tri, nor = corners(me)
    # One consistent pair of directions per plane.
    n = nor.astype(np.float64)
    u = np.cross(np.array([0, 0, 1.0]), n)
    level = np.linalg.norm(u, axis=1) < 1e-3
    u[level] = [1, 0, 0]
    u /= np.linalg.norm(u, axis=1, keepdims=True)
    v = np.cross(n, u)
    st = np.stack([(tri * u[:, None]).sum(2), (tri * v[:, None]).sum(2)], 2)
    away = (tri[:, 0] * n).sum(1)
    planes = {}
    for i, key in enumerate(zip(*(np.round(n * 200).astype(int).T), np.round(away * 500).astype(int))):
        planes.setdefault(key, []).append(i)
    pieces = []
    for faces in planes.values():
        faces = np.array(faces)
        lo, hi = st[faces].min(1), st[faces].max(1)
        left = np.ones(len(faces), bool)
        for first in range(len(faces)):
            if not left[first]:
                continue
            left[first] = False
            group, todo, box = [first], True, [lo[first].copy(), hi[first].copy()]
            while todo:
                near = left & (lo <= box[1] + 0.003).all(1) & (hi >= box[0] - 0.003).all(1)
                more = np.flatnonzero(near)
                todo = len(more) > 0
                left[more] = False
                group += more.tolist()
                if todo:
                    box = [np.minimum(box[0], lo[more].min(0)), np.maximum(box[1], hi[more].max(0))]
            pieces.append((faces[group], *box))
    sizes = np.array([b - a for _, a, b in pieces])
    texel = TEXEL
    while True:
        cells = np.maximum(np.ceil(sizes / texel), 1).astype(int) + 2 * PAD
        turned = cells[:, 1] > cells[:, 0]
        w, h = np.where(turned, cells[:, 1], cells[:, 0]), np.where(turned, cells[:, 0], cells[:, 1])
        for size in (1024, 1536, 2048, 3072, 4096):
            spots, x, y, row = np.zeros((len(pieces), 2), int), 0, 0, 0
            if w.max() <= size:
                for i in np.lexsort((-w, -h)):
                    if x + w[i] > size:
                        x, y, row = 0, y + row, 0
                    spots[i] = x, y
                    x, row = x + w[i], max(row, h[i])
                if y + row <= size:
                    break
        else:
            texel *= 1.12
            continue
        break
    uv = np.empty((len(tri), 3, 2))
    rects, places = [], []
    for i, (faces, lo, hi) in enumerate(pieces):
        inner = cells[i] - 2 * PAD
        q = (st[faces] - lo) / np.maximum(hi - lo, 1e-6) * inner
        q = q[..., ::-1] if turned[i] else q
        uv[faces] = (q + PAD + spots[i]) / size
        rects.append((spots[i][0], spots[i][1], w[i], h[i]))
        f, step = faces[0], (hi - lo) / inner
        du, dv = u[f] * step[0], v[f] * step[1]
        corner = u[f] * lo[0] + v[f] * lo[1] + n[f] * away[faces].mean() + (du + dv) * (0.5 - PAD)
        places.append((corner, dv, du, n[f]) if turned[i] else (corner, du, dv, n[f]))
    layer = me.uv_layers.new(name="Light")
    layer.data.foreach_set("uv", uv.astype(np.float32).ravel())
    log("light picture", size, "pieces", len(pieces), "cm per point %.2f" % (texel * 100))
    return size, rects, places


# ---------- Rooms ----------


def inside(x, y, poly):
    hit, j = False, len(poly) - 1
    for i in range(len(poly)):
        (xi, yi), (xj, yj) = poly[i], poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            hit = not hit
        j = i
    return hit


def boxes_of(poly):
    """A room as at most four upright boxes, biggest first. Reflections are worked out as if each were a room."""
    xs, ys = (sorted({round(p[k], 3) for p in poly}) for k in (0, 1))
    if len(xs) > 40 or len(ys) > 40:
        return [(xs[0], ys[0], xs[-1], ys[-1])]
    full = [[inside((a + b) / 2, (c + d) / 2, poly) for c, d in zip(ys, ys[1:])] for a, b in zip(xs, xs[1:])]
    free, out = [r[:] for r in full], []
    while len(out) < 4:
        best = None
        for i in range(len(xs) - 1):
            open_ = [True] * (len(ys) - 1)
            for k in range(i, len(xs) - 1):
                open_ = [o and full[k][j] for j, o in enumerate(open_)]
                j = 0
                while j < len(open_):
                    if not open_[j]:
                        j += 1
                        continue
                    e = j
                    while e < len(open_) and open_[e]:
                        e += 1
                    new = sum((xs[a + 1] - xs[a]) * (ys[b + 1] - ys[b]) for a in range(i, k + 1) for b in range(j, e) if free[a][b])
                    if best is None or new > best[0] + 1e-6:
                        best = (new, i, k, j, e)
                    j = e
        if best is None or best[0] < (1.5 if out else 0):
            break
        _, i, k, j, e = best
        out.append((xs[i], ys[j], xs[k + 1], ys[e]))
        for a in range(i, k + 1):
            for b in range(j, e):
                free[a][b] = False
    return out or [(xs[0], ys[0], xs[-1], ys[-1])]


class Zones:
    """Which box of which room a point is in."""

    def __init__(self, home):
        self.floors, self.all = [], {}
        for f, floor in enumerate(home["floors"]):
            rooms = []
            for r, room in enumerate(floor["rooms"]):
                if len(room["polygon"]) < 3:
                    continue
                boxes = boxes_of(room["polygon"])
                names = ["%d-%d-%d" % (f, r, k) for k in range(len(boxes))]
                rooms.append((r, room["polygon"], boxes, names))
                for name, b in zip(names, boxes):
                    self.all[name] = (f, b, room["outdoor"])
            self.floors.append(rooms)

    def at(self, floor, x, y, owner=None):
        for r, poly, boxes, names in self.floors[floor]:
            if (r == owner if owner is not None else inside(x, y, poly)):
                far = [max(b[0] - x, x - b[2], 0) + max(b[1] - y, y - b[3], 0) for b in boxes]
                return names[int(np.argmin(far))]
        return "out"


# ---------- Furniture ----------


class Library:
    def __init__(self, folder, scratch, user_models):
        self.folder, self.scratch, self.user = folder, scratch, user_models
        self.known, self.cache = {}, {}
        for path in sorted(glob.glob(os.path.join(folder, "*.json"))):
            a = json.load(open(path))
            self.known.setdefault(a["kind"], []).append(a)

    def pick(self, item):
        """The piece whose shape and color come closest, and the color to give it. None when nothing is close."""
        size, best = [item["w"], item["d"], item["h"]], None
        wanted = [hexcolor(item["color"])]
        if item["kind"] in ("dining-chair", "office-chair") and item.get("accent"):
            wanted.append(hexcolor(item["accent"]))
        for a in self.known.get(item["kind"], []):
            k = [s / max(m, 0.001) for s, m in zip(size, a["size"])][: 2 if item["kind"] == "rug" else 3]
            stretch = max(k) / min(k)
            if stretch > (1.9 if item["kind"] in ("bed", "rug", "wardrobe", "bookcase") else 1.7):
                continue
            color = min(wanted, key=lambda c: np.linalg.norm(c - a["color"]))
            score = math.log(stretch) + 0.7 * float(np.linalg.norm(color - a["color"]))
            if best is None or score < best[0]:
                best = (score, a, color)
        return best and best[1:]

    def load(self, path, key, most=None):
        if key in self.cache:
            return self.cache[key]
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        new = [o for o in bpy.data.objects if o not in before]
        bpy.context.view_layer.update()
        meshes = [o for o in new if o.type == "MESH"]
        for o in meshes:
            at = o.matrix_world.copy()
            o.parent = None
            o.data.transform(at)
            o.matrix_world = Matrix.Identity(4)
        for o in new:
            if o.type != "MESH":
                bpy.data.objects.remove(o)
        if not meshes:
            raise BadHome("empty model")
        select(meshes)
        if len(meshes) > 1:
            bpy.ops.object.join()
        o = bpy.context.view_layer.objects.active
        if most and len(o.data.polygons) > most:
            d = o.modifiers.new("d", "DECIMATE")
            d.ratio = most / len(o.data.polygons)
            bpy.ops.object.modifier_apply(modifier="d")
        while len(o.data.uv_layers) > 1:
            o.data.uv_layers.remove(o.data.uv_layers[1])
        if o.data.uv_layers:
            o.data.uv_layers[0].name = "UVMap"
        else:
            triangulate(o)
            box_uv(o)
        for a in list(o.data.color_attributes):
            o.data.color_attributes.remove(a)
        for c in list(o.users_collection):
            c.objects.unlink(o)
        for i, m in enumerate(o.data.materials):
            m.name = "m_%s_%d" % (key[:24], i)
        self.cache[key] = o.data
        return o.data

    def colored(self, a, color):
        """A library piece with its main color changed. Legs, handles and bedding keep theirs."""
        main = np.array(a["color"])
        # Rugs have patterns of their own, so a small difference stays.
        if np.linalg.norm(color - main) < (0.25 if a["kind"] == "rug" else 0.07):
            return self.load(os.path.join(self.folder, a["id"] + ".glb"), a["id"])
        key = a["id"] + "".join("%02x" % round(c * 255) for c in color)
        if key in self.cache:
            return self.cache[key]
        me = self.load(os.path.join(self.folder, a["id"] + ".glb"), a["id"]).copy()
        light = max(0.04, float(main.mean()))
        for i, m in enumerate(list(me.materials)):
            m = m.copy()
            m.name = "m_%s_%d" % (key, i)
            me.materials[i] = m
            b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
            node = next((n for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and any(l.to_socket.name == "Base Color" for l in n.outputs[0].links)), None)
            if not node:
                continue
            w, h = node.image.size
            px = np.empty(w * h * 4, np.float32)
            node.image.pixels.foreach_get(px)
            px = px.reshape(h, w, 4)[::-1, :, :3]
            near = np.clip((0.34 - np.linalg.norm(px - main, axis=2)) / 0.16, 0, 1)[..., None]
            detail = np.clip(px.mean(2) / light, 0.45, 1.7)[..., None]
            node.image = picture("p_%s_%d" % (key, i), px * (1 - near) + color * detail * near)
        self.cache[key] = me
        return me

    def user_model(self, ref):
        key = "u" + str(ref["id"])
        data = self.user.get(ref["id"])
        if not data:
            return None
        raw = base64.b64decode(data, validate=True)
        size = int.from_bytes(raw[12:16], "little")
        parts = json.loads(raw[20 : 20 + size])
        # A model file may name other files. None are ever read.
        if raw[:4] != b"glTF" or any("uri" in x for k in ("images", "buffers") for x in parts.get(k, [])):
            raise BadHome("model with outside files")
        path = os.path.join(self.scratch, "user%d.glb" % len(self.cache))
        open(path, "wb").write(raw)
        return self.load(path, key, 16000)


def select(objects):
    for o in bpy.context.selected_objects:
        o.select_set(False)
    for o in objects:
        if o.name not in bpy.context.scene.collection.objects and not o.users_collection:
            bpy.context.scene.collection.objects.link(o)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]


def furnish(home, library):
    out, used, simple = [], [], 0
    for n, item in enumerate(home["items"]):
        x, y, e = (number(item[k], -500, 500) for k in ("x", "y", "elevation"))
        size = [number(item[k], 0.004, 20) for k in ("w", "d", "h")]
        me, turn = None, 0
        try:
            if item.get("model"):
                me, turn = library.user_model(item["model"]), int(item["model"]["turn"]) % 360
        except Exception as error:  # their file cannot be used, so the look-alike or the simple shape shows
            log("model left out", type(error).__name__, error)
        if me is None:
            found = library.pick(item)
            if found:
                me = library.colored(*found)
                used.append(found[0]["id"])
        if me is not None:
            me = me.copy()
            me.transform(Matrix.Rotation(-math.radians(turn), 4, "Z"))
            co = np.empty(len(me.vertices) * 3, np.float32)
            me.vertices.foreach_get("co", co)
            co = co.reshape(-1, 3)
            lo, hi = co.min(0), co.max(0)
            co = (co - [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]]) * (np.array(size) / np.maximum(hi - lo, 1e-3))
            me.vertices.foreach_set("co", co.astype(np.float32).ravel())
            me.update()
            me.transform(Matrix.Translation((x, -y, e)) @ Matrix.Rotation(-math.radians(number(item["rotation"], -3600, 3600)), 4, "Z"))
            o = bpy.data.objects.new("i%d" % n, me)
            bpy.context.scene.collection.objects.link(o)
        elif item["shape"]:
            simple += 1
            parts = []
            for s in item["shape"]:
                rough, metal, c = number(s["rough"], 0, 1), number(s["metal"], 0, 1), hexcolor(s["color"])
                clear = s["opacity"] < 1
                name = "glassy" if clear else "s_%s_%d_%d" % (str(s["color"])[:7], round(rough * 20), round(metal * 10))
                parts.append((points(s["pos"]), material(name, c, 0.05 if clear else rough, metal)))
            o = triangles("i%d" % n, parts)
            weld(o, math.radians(40))
            triangulate(o)
            box_uv(o)
        else:
            continue
        out.append((o, item["floor"]))
    log("furniture", len(out), "simple shapes", simple)
    return out, sorted(set(used))


# ---------- Building ----------


def build(home, zones):
    parts, glass, metres = [], [], {}
    for m in home["meshes"]:
        pos, tag, floor = points(m["pos"]), m["tag"], home["floors"][m["floor"]]
        c, side = hexcolor(m["color"]), "o" if m["outside"] else "i"
        if tag == "glass":
            glass.append((pos, material("glass|out|" + side, (1, 1, 1), 0.02)))
            continue
        if tag == "ceiling":
            # Right at the top of the walls, so no line of light shows between them.
            pos[:, 2] = floor["elevation"] + floor["ceiling"] - 0.0005
        if tag == "floor":
            room = floor["rooms"][m["room"]]
            mat, size = floor_material(room["floor"], room["color"])
            metres[mat.name] = size
        else:
            rough = {"wall": 0.85, "ceiling": 0.9, "skirting": 0.45}.get(tag) or max(0.35, number(m["rough"], 0, 1))
            mat = material("%s_%s" % (tag, str(m["color"])[:7]), c, rough)
        # The name carries the floor and side until the faces are sorted into rooms.
        key = "%s|%d|%s" % (mat.name, m["floor"], side)
        if tag in ("floor", "ceiling"):
            key += "|%d" % m["room"]
        mine = bpy.data.materials.get(key)
        if not mine:
            mine = mat.copy()
            mine.name = key
            metres[key] = metres.get(mat.name, 1.0)
        parts.append((pos, mine))
    shell = triangles("shell", parts)
    weld(shell)
    # Floors are cut where one reflection box ends and the next begins.
    bm = bmesh.new()
    bm.from_mesh(shell.data)
    names = [m.name for m in shell.data.materials]
    for f, rooms in enumerate(zones.floors):
        for r, _, boxes, _ in rooms:
            if len(boxes) < 2:
                continue
            materials = {i for i, name in enumerate(names) if name.startswith("floor_") and name.endswith("|%d|i|%d" % (f, r))}
            for b in boxes:
                for axis, at in ((0, b[0]), (0, b[2]), (1, -b[1]), (1, -b[3])):
                    faces = [x for x in bm.faces if x.material_index in materials]
                    geom = faces + list({e for x in faces for e in x.edges}) + list({v for x in faces for v in x.verts})
                    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=((at, 0, 0) if axis == 0 else (0, at, 0)), plane_no=((1, 0, 0) if axis == 0 else (0, 1, 0)))
    bm.to_mesh(shell.data)
    bm.free()
    tops = [(f["elevation"], f["elevation"] + f["ceiling"]) for f in home["floors"]]

    def hidden(face):
        z, up, name = face.calc_center_median().z, face.normal.z, names[face.material_index]
        return name.startswith(("wall_", "skirting_")) and any((up > 0.9 and abs(z - hi) < 0.02) or (up < -0.9 and abs(z - lo) < 0.02) for lo, hi in tops)

    triangulate(shell, hidden)
    box_uv(shell, [metres.get(m.name, 1.0) for m in shell.data.materials])
    pane = triangles("glass", glass) if glass else None
    if pane:
        pane.hide_render = True
    return shell, pane


def lights(home):
    s = bpy.context.scene
    world = bpy.data.worlds.new("w")
    s.world = world
    world.use_nodes = True
    nodes, links = world.node_tree.nodes, world.node_tree.links
    env = nodes.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(OUTSIDE)
    links.new(env.outputs[0], nodes["Background"].inputs[0])
    nodes["Background"].inputs[1].default_value = 1.6

    def add(kind, at, toward=None, **about):
        l = bpy.data.lights.new(kind, "SUN" if kind == "sun" else "AREA")
        for k, v in about.items():
            setattr(l, k, v)
        o = bpy.data.objects.new(kind, l)
        o.location = at
        if toward is not None:
            o.rotation_euler = Vector(toward).to_track_quat("Z", "Y").to_euler()
        s.collection.objects.link(o)
        return l

    x, y, z = (number(v, -1, 1) for v in home["sun"])
    add("sun", (0, 0, 50), (x, -z, y), energy=7, angle=math.radians(1.2), color=(1, 0.9, 0.76))
    for f in home["floors"]:
        for x, z in f["lamps"][:400]:
            add("spot", (x, -z, f["elevation"] + f["ceiling"] - 0.035), shape="DISK", size=0.09, energy=5.5, color=(1, 0.91, 0.79))
        for w in f["windows"][:200]:
            (x, y, z), (nx, nz) = w["at"], w["out"]
            portal = add("portal", (x + nx * 0.12, -(z + nz * 0.12), y), (nx, -nz, 0), shape="RECTANGLE", size=w["w"], size_y=w["h"])
            portal.cycles.is_portal = True


def setup():
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    if os.environ.get("THREADS"):
        s.render.threads_mode, s.render.threads = "FIXED", int(os.environ["THREADS"])  # a container may see more than it may use
    c = s.cycles
    c.max_bounces, c.diffuse_bounces, c.glossy_bounces, c.sample_clamp_indirect = 8, 6, 3, 6
    c.caustics_reflective = c.caustics_refractive = c.use_denoising = c.use_adaptive_sampling = False


# ---------- Working out the light ----------


def denoise(rgb):
    """Takes the grain out with Open Image Denoise, which comes with Blender."""
    path = glob.glob(os.path.join(bpy.__file__.split("/bpy/")[0], "bpy", "lib", "libOpenImageDenoise.so*"))[0]
    lib, P, N = ctypes.CDLL(path), ctypes.c_void_p, ctypes.c_size_t
    for name, result, args in (("oidnNewDevice", P, [ctypes.c_int]), ("oidnCommitDevice", None, [P]), ("oidnNewFilter", P, [P, ctypes.c_char_p]), ("oidnSetSharedFilterImage", None, [P, ctypes.c_char_p, P, ctypes.c_int, N, N, N, N, N]), ("oidnSetFilterBool", None, [P, ctypes.c_char_p, ctypes.c_bool]), ("oidnCommitFilter", None, [P]), ("oidnExecuteFilter", None, [P]), ("oidnGetDeviceError", ctypes.c_int, [P, ctypes.POINTER(ctypes.c_char_p)])):
        f = getattr(lib, name)
        f.restype, f.argtypes = result, args
    out = np.empty_like(rgb)
    h, w = rgb.shape[:2]
    device = lib.oidnNewDevice(1)
    lib.oidnCommitDevice(device)
    f = lib.oidnNewFilter(device, b"RT")
    lib.oidnSetFilterBool(f, b"hdr", True)
    lib.oidnSetSharedFilterImage(f, b"color", rgb.ctypes.data, 3, w, h, 0, 0, 0)
    lib.oidnSetSharedFilterImage(f, b"output", out.ctypes.data, 3, w, h, 0, 0, 0)
    lib.oidnCommitFilter(f)
    lib.oidnExecuteFilter(f)
    why = ctypes.c_char_p()
    if lib.oidnGetDeviceError(device, ctypes.byref(why)):
        raise RuntimeError("denoise: %s" % why.value)
    return out


def fill(rgb, ok):
    """Gives points without light the light of the nearest ones that have it, without their grain."""
    if ok.all():
        return rgb
    share = ndimage.gaussian_filter(ok.astype(np.float32), 2, mode="constant")
    even = ndimage.gaussian_filter(rgb * ok[..., None], (2, 2, 0), mode="constant") / np.maximum(share, 1e-6)[..., None]
    y, x = ndimage.distance_transform_edt(~ok, return_distances=False, return_indices=True)
    return np.where(ok[..., None], rgb, even[y, x])


def bake_passes(name, target, samples, length, read):
    cycles = bpy.context.scene.cycles
    seed = cycles.seed
    passes = min(8, samples)
    result = np.zeros(length, np.float32)
    part = np.empty_like(result)
    for i in range(passes):
        cycles.samples = (samples + i) // passes
        cycles.seed = seed + i
        bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, target=target, use_clear=True)
        read(part)
        part *= cycles.samples / samples
        result += part
        step(name, i + 1, passes)
    cycles.seed = seed
    return result


def bake_shell(shell, size, rects, places, samples):
    im = bpy.data.images.new("light", size, size, float_buffer=True, alpha=True)
    im.colorspace_settings.name = "Non-Color"
    for m in shell.data.materials:
        n = m.node_tree.nodes.new("ShaderNodeTexImage")
        n.image = im
        m.node_tree.nodes.active = n
    s = bpy.context.scene
    b = s.render.bake
    b.use_pass_direct = b.use_pass_indirect = True
    b.use_pass_color = False
    b.margin = 0
    shell.data.uv_layers.active = shell.data.uv_layers["Light"]
    select([shell])
    a = bake_passes("walls", "IMAGE_TEXTURES", samples, size * size * 4, im.pixels.foreach_get)
    a = a.reshape(size, size, 4)
    for m in shell.data.materials:
        for n in [n for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image == im]:
            m.node_tree.nodes.remove(n)
    log("walls done")
    return clean_shell(a[..., :3].copy(), a[..., 3] > 0, rects, hidden_points(shell, a, rects, places))


def hidden_points(shell, a, rects, places):
    """Which points lie inside a wall, or above a ceiling: what they face first is the back of something."""
    me = shell.data
    at = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", at)
    tree = BVHTree.FromPolygons(at.reshape(-1, 3).tolist(), [tuple(p.vertices) for p in me.polygons])
    hidden = np.zeros(a.shape[:2], bool)
    for (x, y, w, h), (corner, right, up, n) in zip(rects, places):
        t = (slice(y, y + h), slice(x, x + w))
        bright, lit = a[t][..., :3].max(2), a[t][..., 3] > 0
        if not lit.any():
            continue
        # Only dark points can be hidden. Every second one is enough.
        dim = (lit & (bright <= 0.1 * np.median(bright[lit & (bright > 1e-4)] if (lit & (bright > 1e-4)).any() else [1])))[::2, ::2]
        way, found = Vector(n), np.zeros(dim.shape, bool)
        for j, i in zip(*np.nonzero(dim)):
            _, facing, _, _ = tree.ray_cast(Vector(corner + right * (2 * i) + up * (2 * j) + n * 0.002), way)
            found[j, i] = facing is not None and facing.dot(way) > 0
        hidden[t] = np.repeat(np.repeat(found, 2, 0), 2, 1)[:h, :w]
    return hidden


def clean_shell(raw, ok, rects, hidden):
    # Hidden points, and the ones right beside them, take the light next to them.
    ok = ok & ~ndimage.binary_dilation(hidden, np.ones((5, 5)))
    blank, usual = np.zeros_like(raw), np.median(raw[ok][::50], 0) if ok.any() else 0
    for x, y, w, h in rects:
        t = (slice(y, y + h), slice(x, x + w))
        # A piece with no light at all lies inside a wall. If a sliver of it shows, it should not be black.
        blank[t] = fill(raw[t], ok[t]) if ok[t].any() else usual
    clean = denoise(np.ascontiguousarray(blank))
    for x, y, w, h in rects:
        t = (slice(y, y + h), slice(x, x + w))
        # Too narrow for the denoiser to tell light from grain: skirting boards and door frames.
        if min(w, h) - 2 * PAD < 16:
            clean[t] = ndimage.gaussian_filter(blank[t], (6 if h > w else 1.5, 6 if w >= h else 1.5, 0), mode="nearest")
            continue
        # Where surfaces meet, a hair of points sees a little of what is behind them: too dark or too bright.
        inner = clean[y + PAD : y + h - PAD, x + PAD : x + w - PAD]
        inner = ndimage.grey_opening(ndimage.grey_closing(inner, (3, 3, 1), mode="mirror"), (3, 3, 1), mode="mirror")
        clean[t] = np.pad(inner, ((PAD, PAD), (PAD, PAD), (0, 0)), mode="edge")
    return clean


def mend_normals(me):
    """Slimming a model leaves a few tiny folded triangles, which bend the light on the flat ones beside them."""
    n = len(me.loops)
    vi, nor, at = np.empty(n, np.int64), np.empty(n * 3, np.float32), np.empty(len(me.vertices) * 3, np.float32)
    me.loops.foreach_get("vertex_index", vi)
    me.corner_normals.foreach_get("vector", nor)
    me.vertices.foreach_get("co", at)
    nor, p = nor.reshape(-1, 3).copy(), at.reshape(-1, 3)[vi].reshape(-1, 3, 3)
    flat = np.repeat(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), 3, 0)
    area = np.linalg.norm(flat, axis=1)
    flat /= np.maximum(area, 1e-12)[:, None]
    bent = ((nor * flat).sum(1) < 0.5) & (area > 1e-8)
    if bent.any():
        nor[bent] = flat[bent]
        me.normals_split_custom_set(nor)


def bake_furniture(pieces, samples):
    for k, (o, _) in enumerate(pieces):
        a = o.data.attributes.new("piece", "INT", "FACE")
        a.data.foreach_set("value", np.full(len(o.data.polygons), k, np.int32))
    select([o for o, _ in pieces])
    if len(pieces) > 1:
        bpy.ops.object.join()
    fu = bpy.context.view_layer.objects.active
    fu.name = "furniture"
    # Short edges, so shadows have points to land on.
    bm = bmesh.new()
    bm.from_mesh(fu.data)
    for most in (0.4, 0.2, 0.1):
        bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if e.calc_length() > most], cuts=1, use_grid_fill=False)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.to_mesh(fu.data)
    bm.free()
    mend_normals(fu.data)
    ca = fu.data.color_attributes.new("Light", "FLOAT_COLOR", "CORNER")
    fu.data.color_attributes.active_color = ca
    select([fu])
    colors = bake_passes("furniture", "VERTEX_COLORS", samples, len(ca.data) * 4, lambda a: ca.data.foreach_get("color", a))
    smooth_furniture(fu, colors)
    log("furniture done", len(fu.data.polygons), "triangles")
    return fu


def smooth_furniture(fu, colors):
    """Evens out the grain between points that face the same way, and lifts points buried in another piece."""
    me = fu.data
    ca = me.color_attributes["Light"]
    v = colors.reshape(-1, 4)
    vi = np.empty(len(ca.data), np.int64)
    me.loops.foreach_get("vertex_index", vi)
    nor = np.empty(len(ca.data) * 3, np.float32)
    me.corner_normals.foreach_get("vector", nor)
    nor = nor.reshape(-1, 3)
    q = np.round(nor * 4).astype(np.int64) + 8
    _, group = np.unique(((vi * 32 + q[:, 0]) * 32 + q[:, 1]) * 32 + q[:, 2], return_inverse=True)
    count = np.bincount(group)
    n = len(count)
    light = np.stack([np.bincount(group, weights=v[:, c]) / count for c in range(3)], 1)
    way = np.stack([np.bincount(group, weights=nor[:, c]) / count for c in range(3)], 1)
    way /= np.maximum(np.linalg.norm(way, axis=1, keepdims=True), 1e-6)
    t = group.reshape(-1, 3)
    edges = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
    alike = np.clip((way[edges[:, 0]] * way[edges[:, 1]]).sum(1), 0, 1) ** 8

    def around(weight):
        total, near = np.zeros(n), np.zeros((n, 3))
        for a, b in ((0, 1), (1, 0)):
            total += np.bincount(edges[:, a], weights=weight, minlength=n)
            for c in range(3):
                near[:, c] += np.bincount(edges[:, a], weights=weight * light[edges[:, b], c], minlength=n)
        return total, near

    for _ in range(8):
        total, near = around(alike)
        near /= np.maximum(total, 1e-6)[:, None]
        dark = (light.mean(1) < 0.6 * near.mean(1)) & (total > 0.5)
        light[dark] = near[dark]
    for _ in range(5):
        lum = light.mean(1) + 0.02
        total, near = around(alike * np.exp(-(np.log(lum[edges[:, 0]] / lum[edges[:, 1]]) ** 2) / 0.5))
        light = (light + near) / (1 + total)[:, None]
    v[:, :3] = np.sqrt(np.clip(light[group] / LIGHT_MAX, 0, 1))
    v[:, 3] = 1
    ca.data.foreach_set("color", v.ravel().astype(np.float32))


def sort_into_rooms(o, zone_of):
    """Splits the materials by room, so every surface reflects its own room. Names become material|room|side."""
    me = o.data
    index = np.empty(len(me.polygons), np.int32)
    me.polygons.foreach_get("material_index", index)
    mats, known = list(me.materials), {}
    for p in me.polygons:
        index[p.index] = known.setdefault((int(index[p.index]), zone_of(p, mats)), len(known))
    me.materials.clear()
    for i, zone in known:
        name = mats[i].name.split("|")
        m = mats[i].copy()
        m.name = "%s|%s|%s" % (name[0], zone, name[2] if len(name) > 2 else "i")
        me.materials.append(m)
    me.polygons.foreach_set("material_index", index)
    me.update()


def panoramas(home, zones, folder, samples):
    s = bpy.context.scene
    data = bpy.data.cameras.new("p")
    cam = bpy.data.objects.new("p", data)
    s.collection.objects.link(cam)
    s.camera = cam
    data.type, data.panorama_type, data.clip_start = "PANO", "EQUIRECTANGULAR", 0.02
    s.cycles.samples = samples
    s.render.use_persistent_data = True  # only here: with it on, baking after a picture gives nothing
    s.render.resolution_x, s.render.resolution_y = 512, 256
    s.render.image_settings.file_format = "OPEN_EXR"
    s.render.filepath = os.path.join(folder, "p.exr")
    tall = [(i["floor"], i["x"], i["y"], max(i["w"], i["d"]) / 2 + 0.15) for i in home["items"] if i["h"] > 1.3 and i["kind"] != "shower"]
    out = {}
    for name, (f, (x0, y0, x1, y1), outdoor) in zones.all.items():
        floor = home["floors"][f]
        spots = [(x0 + (x1 - x0) * a, y0 + (y1 - y0) * b) for a, b in ((0.5, 0.5), (0.35, 0.5), (0.65, 0.5), (0.5, 0.35), (0.5, 0.65))]
        x, y = next((q for q in spots if not any(g == f and math.dist(q, (a, b)) < r for g, a, b, r in tall)), spots[0])
        z = floor["elevation"] + 1.45
        cam.location, cam.rotation_euler = (x, -y, z), (math.pi / 2, 0, 0)
        bpy.ops.render.render(write_still=True)
        im = bpy.data.images.load(s.render.filepath)
        a = np.empty(512 * 256 * 4, np.float32)
        im.pixels.foreach_get(a)
        bpy.data.images.remove(im)
        a = denoise(np.ascontiguousarray(a.reshape(256, 512, 4)[::-1, :, :3]))
        Image.fromarray((np.sqrt(np.clip(a / PROBE_MAX, 0, 1)) * 255 + 0.5).astype(np.uint8)).save(os.path.join(folder, "probe-%s.webp" % name), quality=92)
        edge, top = 0.08, floor["elevation"] + (floor["ceiling"] - 0.015 if not outdoor else 6)
        out[name] = {"at": [x, z, y], "min": [x0 + edge, floor["elevation"], y0 + edge], "max": [x1 - edge, top, y1 - edge]}
        step("rooms", len(out), len(zones.all))
    log("reflections done", len(out))
    return out


# ---------- Saving ----------


def save_glb(o, name, folder, colors):
    o.hide_render = False
    select([o])
    if colors:
        o.data.color_attributes.active_color = o.data.color_attributes["Light"]
        o.data.color_attributes.render_color_index = o.data.color_attributes.find("Light")
    path = os.path.join(folder, name + ".glb")
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_image_format="WEBP", export_image_quality=82, export_vertex_color="ACTIVE" if colors else "NONE", export_animations=False, export_all_vertex_colors=False)
    small = os.path.join(folder, name + "-small.glb")
    tool = os.environ.get("GLTF_TRANSFORM", "gltf-transform")
    subprocess.run([tool, "meshopt", path, small, "--level", "medium", "--quantize-texcoord", "16", "--quantize-position", "16", "--quantize-color", "8", "--quantize-normal", "10"], check=True, stdout=subprocess.DEVNULL)
    return small


def save_light(light, path):
    x = np.clip(light[::-1] / LIGHT_MAX, 0, 1)
    x = np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(np.maximum(x, 1e-9), 1 / 2.4) - 0.055) * 255
    # A little noise hides the steps between shades.
    x += np.random.default_rng(1).random(x.shape, dtype=np.float32) - 0.5
    Image.fromarray(np.clip(x + 0.5, 0, 255).astype(np.uint8)).save(path, quality=93, method=4)


def pack(path, about, files):
    about["files"] = [{"name": name, "size": os.path.getsize(file)} for name, file in files]
    head = json.dumps(about).encode()
    head += b" " * (-len(head) % 4)
    with open(path, "wb") as out:
        out.write(b"FNP1" + len(head).to_bytes(4, "little") + head)
        for _, file in files:
            with open(file, "rb") as f:
                shutil.copyfileobj(f, out)


def make(home, target, assets, quality=1.0):
    check(home)
    step("build", 0, 1)
    folder = tempfile.mkdtemp()
    try:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        zones = Zones(home)
        shell, glass = build(home, zones)
        library = Library(assets, folder, home.get("models") or {})
        pieces, used = furnish(home, library)
        lights(home)
        setup()
        log("built")
        about = {"furniture": used, "lamps": [[x, f["elevation"] + f["ceiling"], z] for f in home["floors"] for x, z in f["lamps"]]}
        size, rects, places = lay_out(shell)
        step("build", 1, 1)
        save_light(bake_shell(shell, size, rects, places, max(4, round(48 * quality))), os.path.join(folder, "light.webp"))
        floor_of = [f for _, f in pieces]
        fu = bake_furniture(pieces, max(8, round(128 * quality))) if pieces else None
        about["zones"] = panoramas(home, zones, folder, max(8, round(24 * quality)))

        step("save", 0, 1)

        def shell_zone(p, mats):
            parts = mats[p.material_index].name.split("|")
            floor = int(parts[1])
            c, n = p.center, p.normal
            if len(parts) == 4:  # Floor and ceiling extensions use their own room's nearest reflection box.
                return zones.at(floor, c.x, -c.y, int(parts[3]))
            return next((z for k in (0.05, 0.15, 0.3) if (z := zones.at(floor, c.x + n.x * k, -(c.y + n.y * k))) != "out"), "out")

        sort_into_rooms(shell, shell_zone)
        files = [("shell.glb", save_glb(shell, "shell", folder, False))]
        if fu:
            which = np.empty(len(fu.data.polygons), np.int32)
            fu.data.attributes["piece"].data.foreach_get("value", which)
            middle = np.empty(len(which) * 3, np.float32)
            fu.data.polygons.foreach_get("center", middle)
            middle = middle.reshape(-1, 3)
            room = [zones.at(f, *(lambda c: (c[0], -c[1]))(middle[which == k].mean(0))) if (which == k).any() else "out" for k, f in enumerate(floor_of)]
            sort_into_rooms(fu, lambda p, _: room[which[p.index]])
            files.append(("furniture.glb", save_glb(fu, "furniture", folder, True)))
        if glass:
            files.append(("glass.glb", save_glb(glass, "glass", folder, False)))
        files.append(("light.webp", os.path.join(folder, "light.webp")))
        files += [("probe-%s.webp" % z, os.path.join(folder, "probe-%s.webp" % z)) for z in about["zones"]]
        pack(target, about, files)
        log("saved", os.path.getsize(target) // 1024, "KB")
    finally:
        shutil.rmtree(folder, ignore_errors=True)


if __name__ == "__main__":
    make(json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3], float(sys.argv[4]) if len(sys.argv) > 4 else 1.0)
