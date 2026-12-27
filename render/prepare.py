"""Gets the furniture library ready: downloads each model in library.json from Amazon Berkeley Objects (CC BY 4.0),
makes it light, and writes it to the assets folder with its size and main color.

    python prepare.py ASSETS [DOWNLOADS] [part/parts]
"""
import json
import os
import sys
import urllib.request

import bpy
import numpy as np
from mathutils import Matrix

SOURCE = "https://amazon-berkeley-objects.s3.amazonaws.com/3dmodels/original/"
HERE = os.path.dirname(os.path.abspath(__file__))
# Soft shapes need more triangles before their folds look right.
FACES = {"sofa": 14000, "armchair": 11000, "bed": 24000, "office-chair": 12000, "rug": 1500, "decor": 6000}
PICTURE = {"sofa": 1024, "bed": 1024, "rug": 1024, "dining-table": 1024, "tv-console": 1024, "sideboard": 1024}


def main_color(o):
    """The color that covers most of the piece, from its picture where the surface uses it. sRGB, 0 to 1."""
    me = o.data
    uv = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers[0].data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2)
    colors, weights = [], []
    for k, m in enumerate(me.materials):
        image = next((n.image for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.outputs[0].links and n.outputs[0].links[0].to_socket.name == "Base Color"), None)
        if not image:
            continue
        w, h = image.size
        px = np.empty(w * h * 4, np.float32)
        image.pixels.foreach_get(px)
        px = px.reshape(h, w, 4)[..., :3]
        for p in me.polygons:
            if p.material_index == k:
                c = uv[p.loop_start : p.loop_start + p.loop_total].mean(0) % 1
                colors.append(px[min(h - 1, int(c[1] * h)), min(w - 1, int(c[0] * w))])
                weights.append(p.area)
    if not colors:
        return [0.6, 0.6, 0.6]
    colors, weights = np.array(colors), np.array(weights)
    boxes = (colors * 7.99).astype(int) @ np.array([64, 8, 1])
    best = np.bincount(boxes, weights=weights).argmax()
    near = np.linalg.norm(colors - np.average(colors[boxes == best], axis=0, weights=weights[boxes == best]), axis=1) < 0.18
    return np.average(colors[near], axis=0, weights=weights[near]).round(4).tolist()


def slim(source, target, kind):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=source)
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    for o in meshes:
        at = o.matrix_world.copy()
        o.parent = None
        o.data.transform(at)
        o.matrix_world = Matrix.Identity(4)
    for o in [o for o in bpy.data.objects if o.type != "MESH"]:
        bpy.data.objects.remove(o)
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    me = o.data
    most = FACES.get(kind, 8000)
    if len(me.polygons) > most:
        d = o.modifiers.new("d", "DECIMATE")
        d.ratio = most / len(me.polygons)
        bpy.ops.object.modifier_apply(modifier="d")
    while len(me.uv_layers) > 1:
        me.uv_layers.remove(me.uv_layers[1])
    for a in list(me.color_attributes):
        me.color_attributes.remove(a)
    size = PICTURE.get(kind, 512)
    for im in bpy.data.images:
        if im.size[0] > size:
            im.scale(size, size)
            im.pack()
    co = np.empty(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    lo, hi = co.min(0), co.max(0)
    co -= np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]])
    me.vertices.foreach_set("co", co.ravel())
    me.update()
    color = main_color(o)
    bpy.ops.export_scene.gltf(filepath=target, export_image_format="JPEG", export_image_quality=88, export_animations=False)
    return {"size": [round(float(v), 4) for v in hi - lo], "color": color}


if __name__ == "__main__":
    assets = sys.argv[1]
    downloads = sys.argv[2] if len(sys.argv) > 2 else os.path.join(assets, "downloads")
    part, parts = map(int, (sys.argv[3] if len(sys.argv) > 3 else "0/1").split("/"))
    os.makedirs(assets, exist_ok=True)
    os.makedirs(downloads, exist_ok=True)
    todo = [(kind, m) for kind, models in json.load(open(os.path.join(HERE, "library.json"))).items() for m in models]
    for kind, m in todo[part::parts]:
        raw = os.path.join(downloads, m["id"] + ".glb")
        if not os.path.exists(raw):
            urllib.request.urlretrieve(SOURCE + m["path"], raw)
        about = slim(raw, os.path.join(assets, m["id"] + ".glb"), kind)
        json.dump({"id": m["id"], "kind": kind, **about}, open(os.path.join(assets, m["id"] + ".json"), "w"))
