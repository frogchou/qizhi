"""Run with Blender -b campus-refined.blend --python this_file.py -- output_directory."""
import json
import sys
from collections import defaultdict
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

from runpy import run_path
from types import SimpleNamespace

surfaces = SimpleNamespace(**run_path(str(Path(__file__).with_name("mac-campus-surfaces.py"))))
details = SimpleNamespace(**run_path(str(Path(__file__).with_name("mac-campus-detail.py"))))


directory = Path(sys.argv[sys.argv.index("--") + 1])
directory.mkdir(parents=True, exist_ok=True)
keys = ["intake", "hub", "agents", "assets", "runtime", "output"]
source = bpy.context.scene
building_parts = {}
wall_surfaces = (
    "保留后侧山墙", "北侧永久墙", "蓝绿玻璃模块", "竖向蓝绿锯齿采光片",
    "验收仓西侧实墙", "交付门两侧东墙", "剖切保留北墙下裙",
)
for key in keys:
    shell = bpy.data.collections.get("shell-" + key)
    if key == "hub":
        shell = bpy.data.collections["asset-hub · 智能体中台"]
    for obj in shell.all_objects:
        groups = [c.name for c in obj.users_collection]
        part = "cover" if any(
            token in name for token in ("shell_cut", "roof_cut", "module_signage")
            for name in groups
        ) else "shell"
        if part == "shell" and obj.name.startswith(wall_surfaces):
            part = "walls"
        if key == "hub" and part == "cover" and obj.name.startswith(
            ("窗竖框", "立面水平分缝", "门顶深框", "南门雨檐")
        ):
            part = "window-frame"
        building_parts[obj.name] = f"{key}-{part}"
    room = next(c for c in bpy.data.collections if c.name == "interior-" + key)
    for obj in room.all_objects:
        building_parts[obj.name] = f"{key}-inside"

# Keep station meshes separate below each room layer for object picking.
station_prefixes = {
    "intake-inside": {
        "channels": ("可替换渠道底座",),
        "receiving": ("接单台",),
    },
    "hub-inside": {
        "dispatch": ("八角调度岛", "石墨调度岛", "调度岛", "调度台", "台面拓扑", "分派端口"),
        "hub-wait": ("等待托盘 · 通用窄槽",),
        "hub-standby": ("工作位台面.001", "工作位脚座.001", "工作位屏支架.001",
                        "工作位倾斜屏.001", "工作位地坪支座.001"),
    },
    "agents-inside": {
        "execution": ("可替换智能体工位",),
        "merge": ("三路汇合台",),
    },
    "assets-inside": {"lookup": ("资料查阅台",)},
    "runtime-inside": {"racks": ("可伸缩通用机柜",)},
    "output-inside": {
        "review": ("验收等待托盘",),
        "receipt": ("交付回执台",),
    },
}

cart_objects = {
    obj.name for obj in bpy.data.collections["默认全景 · 三辆带货斗牵引车"].all_objects
}
billboard = bpy.data.collections["site-gate-billboard"]
billboard_objects = {obj.name for obj in billboard.all_objects}
billboard_origin = bpy.data.objects[billboard.name].matrix_world.translation
# Place the sign behind the hub, on the grass beside the courtyard path.
billboard_placement = (
    Matrix.Translation(Vector((4.9, 12.2, 0)))
    @ Matrix.Scale(0.76, 4)
    @ Matrix.Translation(-billboard_origin)
)
camera_manifest = {}


def coordinate(v):
    return tuple(round(float(x), 5) for x in (v.x, v.z, -v.y))


def camera_spec(camera):
    # The cutaway cameras belong to inactive Blender scenes. Their evaluated
    # matrix_world can still be identity until that scene is opened.
    matrix = Matrix.LocRotScale(
        camera.location, camera.rotation_euler.to_quaternion(), camera.scale
    )
    forward = matrix.to_3x3() @ Vector((0, 0, -1))
    up = matrix.to_3x3() @ Vector((0, 1, 0))
    return {
        "position": coordinate(matrix.translation),
        "target": coordinate(matrix.translation + forward),
        "up": coordinate(up),
        "width": camera.data.ortho_scale,
    }


for key, number in zip(keys, range(17, 23)):
    shot = next(s for s in bpy.data.scenes if s.name.startswith(f"{number} "))
    camera_manifest[key] = camera_spec(shot.camera)

roads = {}
for obj in bpy.data.collections["site-roads"].objects:
    if obj.type == "CURVE" and obj.name.endswith("中心线"):
        roads[obj.name] = [
            coordinate(obj.matrix_world @ Vector(p.co[:3]))
            for p in obj.data.splines[0].points
        ]

# Join the hub's south approach to the asset loading spur ahead of the waiting bay.
asset_connector = "中台至资产仓 中心线"
roads[asset_connector] = [
    (0, 0, 5.12),
    (-5.5, 0, 5.12),
    (-9.1, 0, 2.7),
    (-11.8, 0, 0.2),
    (-14.1, 0, -3.6),
    (-17.4, 0, -4.3),
    *roads["资产仓支路 中心线"][1:],
]
# This planting island and its western tree occupy the new road corridor.
displaced_greenery = {
    "园区林缘小岛石边.003",
    "园区林缘小岛混合植床面.003",
    "园区林缘小岛地被.003",
    "园区林缘小岛乔木",
    # Open sightlines beside the hub approach while preserving the waiting bay.
    "中台翼侧低矮石池预制石边",
    "中台翼侧低矮石池种植土",
    "门厅低种植池.002",
}


def thin_groundcover(mesh):
    # A blade or a flower head is a separate component. Sample whole
    # components so the geometry left in the planters keeps its shape.
    working = bmesh.new()
    working.from_mesh(mesh)
    seen = set()
    discarded = []
    keep = True
    for vertex in working.verts:
        if vertex in seen:
            continue
        component = [vertex]
        seen.add(vertex)
        for point in component:
            for edge in point.link_edges:
                neighbor = edge.other_vert(point)
                if neighbor not in seen:
                    seen.add(neighbor)
                    component.append(neighbor)
        if not keep:
            discarded.extend(component)
        keep = not keep
    bmesh.ops.delete(working, geom=discarded, context="VERTS")
    working.to_mesh(mesh)
    working.free()


decimated = set()
for obj in bpy.data.collections["厂区配套 · 精细版"].all_objects:
    if obj.type != "MESH" or obj.name in displaced_greenery:
        continue
    mesh = obj.data
    if mesh in decimated or not any(m and m.name.startswith("地被 ·") for m in mesh.materials):
        continue
    thin_groundcover(mesh)
    decimated.add(mesh)

camera_manifest["overview"] = camera_spec(source.camera)
manifest = {"cameras": camera_manifest, "roads": roads}
(directory / "layout.json").write_text(
    json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
    encoding="utf-8",
)

# Keep the shape-defining bevels, with fewer segments. Small bevel
# profiles rarely cover a pixel in the fixed campus and room cameras.
for obj in bpy.data.objects:
    for modifier in obj.modifiers:
        if modifier.type == "BEVEL":
            modifier.segments = 1
            if modifier.width < 0.018:
                modifier.show_viewport = False
        elif modifier.type == "WEIGHTED_NORMAL":
            modifier.show_viewport = False

geometry = defaultdict(lambda: ([], []))
# Own the finishes separately so the rest of the shared materials stay intact.
def finish(source, name, color, roughness, metallic):
    material = bpy.data.materials[source].copy()
    material.name = name
    shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Roughness"].default_value = roughness
    material.diffuse_color = (*color, 1)
    return material.name


roof = finish("panel_silver", "协作屋顶 · 缎面石墨", (0.102, 0.139, 0.152), 0.64, 0.36)
archive_case = finish("暖白涂装", "资料箱 · 暖白涂装灰绿", (0.33, 0.40, 0.37), 0.68, 0)
receiving_roof = finish("concrete_warm", "验收屋面 · 温灰", (0.38, 0.39, 0.36), 0.87, 0)

bpy.context.view_layer.update()
depsgraph = bpy.context.evaluated_depsgraph_get()
for item in depsgraph.object_instances:
    obj = item.object
    if obj.type != "MESH" or obj.hide_render or obj.name.startswith("影棚"):
        continue
    name = obj.original.name
    owner = item.parent.original.name if item.is_instance and item.parent else name
    if owner in displaced_greenery:
        continue
    layer = building_parts.get(owner, building_parts.get(name, "site"))
    if owner in cart_objects or obj.original.name in cart_objects:
        layer = "sample-carts"
    if owner.startswith("可替换智能体工位"):
        layer = "agents-inside"
    station = next(
        (key for key, prefixes in station_prefixes.get(layer, {}).items()
         if owner.startswith(prefixes)),
        None,
    )
    # Apply only renderable meshes. The source scene already controls
    # visibility of its alternative demo view layers and background plate.
    data = obj.data
    if not data.materials or not len(data.polygons):
        continue
    matrix = item.matrix_world.copy()
    if owner in billboard_objects or name in billboard_objects:
        matrix = billboard_placement @ matrix
    used = {}
    if layer != "site" and not layer.startswith("hub-"):
        details.refine_workshop(geometry, layer, station, name, data, matrix)
    replacement = None
    if layer.startswith("agents-") and name.startswith(
        ("折形银灰金属屋顶", "锯齿斜边", "锯齿前山墙细边")
    ):
        replacement = roof
    elif layer == "assets-inside" and name.split(".")[0] == "资料箱":
        # Keep alternating shelf groups distinct from their surrounding steelwork.
        index = int(name.rsplit(".", 1)[-1]) if "." in name else 0
        if (index % 4 + index // 12) % 3 != 1:
            replacement = archive_case
    elif layer == "output-cover" and name.startswith(("验收暖灰顶板", "长条天窗端墙")):
        replacement = receiving_roof
    for poly in data.polygons:
        material = data.materials[poly.material_index]
        if material is None:
            continue
        material_name = replacement or material.name
        verts, faces = geometry[(layer, station, material_name)]
        index_by_source = used.setdefault(material_name, {})
        indices = []
        for idx in poly.vertices:
            if idx not in index_by_source:
                index_by_source[idx] = len(verts)
                verts.append(tuple(matrix @ data.vertices[idx].co))
            indices.append(index_by_source[idx])
        if matrix.is_negative:
            indices.reverse()
        faces.append(indices)

def connector_mesh(anchors):
    # The route manifest includes the final loading spur. Its existing road
    # surface begins at the junction, so only build up to that endpoint.
    points = [Vector((x, -z)) for x, _, z in anchors[:-1]]
    centerline = [points[0]]
    for index, point in enumerate(points[1:-1], start=1):
        enter = point + (points[index - 1] - point).normalized() * 0.7
        exit = point + (points[index + 1] - point).normalized() * 0.7
        for step in range(6):
            t = step / 5
            centerline.append(enter.lerp(point, t).lerp(point.lerp(exit, t), t))
    centerline.append(points[-1])

    asphalt = "沥青 · 石墨绿细骨料"
    vertices, faces = geometry["site", None, asphalt]
    start = len(vertices)
    for i, point in enumerate(centerline):
        direction = (centerline[min(i + 1, len(centerline) - 1)] -
                     centerline[max(i - 1, 0)]).normalized()
        normal = Vector((-direction.y, direction.x)) * 0.9
        for side in (point + normal, point - normal):
            vertices.append((side.x, side.y, 0.0278))
        if i:
            base = start + 2 * i
            faces.append((base - 2, base - 1, base + 1, base))

    paint = "车道涂料 · 象牙"
    vertices, faces = geometry["site", None, paint]
    distance = 0.0
    stripe_at = 2.0
    for start_pt, end_pt in zip(centerline, centerline[1:]):
        step = end_pt - start_pt
        length = step.length
        while stripe_at + 0.42 < distance + length - 0.08:
            if stripe_at - 0.42 > distance + 0.08:
                run = step.normalized()
                cross = Vector((-run.y, run.x)) * 0.038
                center = start_pt + run * (stripe_at - distance)
                a, b = center - run * 0.42, center + run * 0.42
                base = len(vertices)
                vertices.extend((p.x, p.y, 0.031) for p in
                                (a + cross, a - cross, b - cross, b + cross))
                faces.append((base, base + 1, base + 2, base + 3))
            stripe_at += 2.0
        distance += length


connector_mesh(roads[asset_connector])

# Keep the driveway visible through the quieter pedestrian forecourt.
vertices, faces = geometry["site", None, "浅色预制混凝土"]
start = len(vertices)
vertices.extend([
    (-3.55, -6.19, 0.018), (3.75, -6.19, 0.018),
    (3.75, -4.23, 0.018), (-3.55, -4.23, 0.018),
])
faces.append(tuple(range(start, start + 4)))

for side in ("南面（入园） 牌面", "北面（出园） 牌面"):
    details.panel_rails(geometry["site", None, "panel_silver"],
                        bpy.data.objects[side], billboard_placement)

details.trim_worktop(
    geometry["hub-inside", "dispatch", "panel_silver 缎面银"],
    bpy.data.objects["调度岛工作台面"],
)

# GLB cannot represent the procedural paving and grass nodes of the Blender
# source. Preserve their authored swatches as compact realtime PBR materials.
realtime_materials = {}
for _, _, material in geometry:
    if material in realtime_materials:
        continue
    original = bpy.data.materials[material]
    surface = original.copy()
    if surface.node_tree:
        shader = next(
            (n for n in surface.node_tree.nodes if n.type == "BSDF_PRINCIPLED"),
            None,
        )
        if shader and shader.inputs["Base Color"].is_linked:
            for link in list(shader.inputs["Base Color"].links):
                surface.node_tree.links.remove(link)
            surface.node_tree.nodes[shader.name].inputs["Base Color"].default_value = (
                original.diffuse_color
            )
    realtime_materials[material] = surface

stage = bpy.data.scenes.new("macOS campus")
bpy.context.window.scene = stage
roots = {}
station_roots = {}
for (layer, station, material), (verts, faces) in geometry.items():
    if not faces:
        continue
    if layer not in roots:
        root = bpy.data.objects.new(layer, None)
        stage.collection.objects.link(root)
        roots[layer] = root
    parent = roots[layer]
    if station:
        if station not in station_roots:
            node = bpy.data.objects.new("station-" + station, None)
            stage.collection.objects.link(node)
            node.parent = parent
            station_roots[station] = node
        parent = station_roots[station]
    mesh = bpy.data.meshes.new(f"{station or layer} · {material}")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(mesh.name, mesh)
    stage.collection.objects.link(obj)
    obj.parent = parent
    surface = realtime_materials[material]
    mesh.materials.append(surface)
    surfaces.add_surface(mesh, surface)

bpy.ops.export_scene.gltf(
    filepath=str(directory / "campus.glb"),
    export_format="GLB",
    use_active_scene=True,
    export_cameras=False,
    export_lights=False,
    export_animations=False,
    export_extras=True,
)
surfaces.write_surfaces(directory)

missing = {key for stations in station_prefixes.values() for key in stations} - station_roots.keys()
if missing:
    raise RuntimeError(f"Missing campus station meshes: {sorted(missing)}")
print("Stations:", sorted(station_roots))
print("Layers:", {key: len(root.children) for key, root in roots.items()})
