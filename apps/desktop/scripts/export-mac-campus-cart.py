"""Run with Blender -b common-cart-refined.blend --python this_file.py -- cart.glb."""
import sys
from collections import defaultdict
from pathlib import Path

import bpy

from runpy import run_path
from types import SimpleNamespace

surfaces = SimpleNamespace(**run_path(str(Path(__file__).with_name("mac-campus-surfaces.py"))))
details = SimpleNamespace(**run_path(str(Path(__file__).with_name("mac-campus-detail.py"))))


destination = sys.argv[sys.argv.index("--") + 1]
source = bpy.data.collections["common-cart"]
for obj in source.all_objects:
    for modifier in obj.modifiers:
        if modifier.type == "BEVEL":
            modifier.segments = 1

bpy.context.view_layer.update()
depsgraph = bpy.context.evaluated_depsgraph_get()
groups = defaultdict(lambda: ([], []))
source_names = {obj.name for obj in source.all_objects}
cargo_parts = 0
for item in depsgraph.object_instances:
    obj = item.object
    owner = item.parent.original.name if item.is_instance and item.parent else obj.original.name
    if obj.type != "MESH" or owner not in source_names:
        continue
    if owner == "可卸文件箱":
        cargo_parts += 1
    mesh = obj.data
    matrix = item.matrix_world.copy()
    indices_by_material = defaultdict(dict)
    for polygon in mesh.polygons:
        material = mesh.materials[polygon.material_index]
        vertices, faces = groups[material]
        indices = indices_by_material[material]
        face = []
        for index in polygon.vertices:
            if index not in indices:
                indices[index] = len(vertices)
                vertex = matrix @ mesh.vertices[index].co
                if owner == "可卸文件箱":
                    vertex.z = 0.30 + (vertex.z - 0.30) * 1.28
                vertices.append(vertex)
            face.append(indices[index])
        faces.append(face if not matrix.is_negative else face[::-1])

if cargo_parts == 0:
    raise RuntimeError("Missing file box instance in the cart model")
print("Cargo mesh parts:", cargo_parts)

aluminum = groups[bpy.data.materials["货斗 · 轻型铝板"]]
rubber = groups[bpy.data.materials["轮胎 · 炭灰橡胶"]]
for x, outside in ((-0.715, 0.428), (0.245, 0.388), (0.995, 0.388)):
    for side in (-1, 1):
        details.wheel_ring(aluminum, x, side * (outside + 0.001), 0.14, 0.072, 0.105, side)
        details.wheel_ring(rubber, x, side * (outside + 0.002), 0.14, 0.036, 0.057, side, 12)

for side in (-1, 1):
    for x in (-0.972, -0.458):
        details.box(aluminum, (x, side * 0.213, 0.502), (0.025, 0.014, 0.328))
    details.box(aluminum, (-0.716, side * 0.216, 0.612), (0.47, 0.008, 0.016))

stage = bpy.data.scenes.new("Cart")
bpy.context.window.scene = stage
for material, (vertices, faces) in groups.items():
    mesh = bpy.data.meshes.new(material.name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    mesh.materials.append(material)
    surfaces.add_surface(mesh, material)
    stage.collection.objects.link(bpy.data.objects.new(material.name, mesh))

bpy.ops.export_scene.gltf(
    filepath=destination,
    export_format="GLB",
    use_active_scene=True,
    export_animations=False,
    export_extras=True,
)
