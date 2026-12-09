"""Small, meter-scale details for the entrance, logistics tug and dispatch island."""

from math import cos, sin, tau
from mathutils.geometry import convex_hull_2d


def box(bucket, center, size):
    vertices, faces = bucket
    base = len(vertices)
    x, y, z = center
    dx, dy, dz = (value * 0.5 for value in size)
    vertices.extend((
        (x-dx, y-dy, z-dz), (x+dx, y-dy, z-dz),
        (x+dx, y+dy, z-dz), (x-dx, y+dy, z-dz),
        (x-dx, y-dy, z+dz), (x+dx, y-dy, z+dz),
        (x+dx, y+dy, z+dz), (x-dx, y+dy, z+dz),
    ))
    faces.extend(tuple(base + i for i in face) for face in (
        (3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4),
        (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7),
    ))


def panel_rails(bucket, face, placement):
    matrix = placement @ face.matrix_world
    bounds = [matrix @ vertex.co for vertex in face.data.vertices]
    lo = tuple(min(v[axis] for v in bounds) for axis in range(3))
    hi = tuple(max(v[axis] for v in bounds) for axis in range(3))
    cx = (lo[0] + hi[0]) / 2
    cz = (lo[2] + hi[2]) / 2
    y = lo[1] - 0.015 if face.name.startswith("南面") else hi[1] + 0.015
    for z in (lo[2] + 0.065, hi[2] - 0.065):
        box(bucket, (cx, y, z), (hi[0] - lo[0] - 0.045, 0.048, 0.058))
    for x in (lo[0] + 0.075, hi[0] - 0.075):
        box(bucket, (x, y, cz), (0.058, 0.048, hi[2] - lo[2] - 0.18))


def wheel_ring(bucket, x, y, z, inside, outside, side, steps=16):
    vertices, faces = bucket
    base = len(vertices)
    for radius in (inside, outside):
        vertices.extend(
            (x + cos(tau * i / steps) * radius, y, z + sin(tau * i / steps) * radius)
            for i in range(steps)
        )
    for i in range(steps):
        nxt = (i + 1) % steps
        face = tuple(base + j for j in (i, steps + i, steps + nxt, nxt))
        faces.append(face if side < 0 else face[::-1])


def trim_worktop(bucket, worktop):
    points = [worktop.matrix_world @ vertex.co for vertex in worktop.data.vertices]
    top = max(point.z for point in points)
    outline = [point.xy for point in points if point.z > top - 0.01]
    contour = [outline[i] for i in convex_hull_2d(outline)]
    vertices, faces = bucket
    base = len(vertices)
    for scale in (0.95, 0.966):
        vertices.extend((p.x * scale, p.y * scale, top + 0.0018) for p in contour)
    sides = len(contour)
    for i in range(sides):
        nxt = (i + 1) % sides
        faces.append((base + i, base + i + sides, base + nxt + sides, base + nxt))


def refine_workshop(geometry, layer, station, name, data, matrix):
    # Attach details to authored meshes so they follow station instances.
    part = name.split(".")[0]
    if part not in {
        "接单台台面", "入口柜体", "L 形操作台台面", "机械臂基座", "汇合台基座",
        "资料查阅台台面", "三层资料货架层板", "机架顶盖", "服务器抽屉",
        "直通等待台", "出库滚筒底座", "回执台窄读数板",
        "宽雨棚", "银白冷却箱", "验收楼南侧发货雨棚", "实体铭牌独立背板",
    }:
        return
    corners = [matrix @ vertex.co for vertex in data.vertices]
    low = tuple(min(p[i] for p in corners) for i in range(3))
    high = tuple(max(p[i] for p in corners) for i in range(3))
    x, y, z = ((a + b) / 2 for a, b in zip(low, high))
    width, depth, height = (b - a for a, b in zip(low, high))
    metal = geometry[layer, station, "panel_silver"]
    dark = geometry[layer, station, "frame_graphite"]
    teal = geometry[layer, station, "track_idle"]

    if part in {"宽雨棚", "验收楼南侧发货雨棚"}:
        box(metal, (x, low[1] - .017, high[2] - .036), (width, .052, .058))
        box(dark, (x, low[1] - .026, high[2] - .074), (width - .03, .041, .016))
    elif part == "实体铭牌独立背板":
        # A recessed metal bead leaves the original warm-white lettering intact.
        for edge in (low[2] + .023, high[2] - .023):
            box(metal, (x, low[1] - .001, edge), (width - .12, .009, .012))
    elif part == "银白冷却箱":
        box(dark, (x, low[1] - .004, z - .016), (width * .76, .011, height * .49))
        for i in range(4):
            box(metal, (x, low[1] - .013, z + (i - 1.5) * height * .11),
                (width * .74, .012, .012))
    elif part in {"接单台台面", "L 形操作台台面", "资料查阅台台面"}:
        # Inset the inch-wide metal band beneath the top surface.
        box(metal, (x, low[1] - .004, high[2] - .027), (width - .025, .013, .024))
        box(dark, (x + width * .31, y + depth * .16, high[2] + .007),
            (width * .17, depth * .32, .014))
    elif part == "入口柜体":
        box(dark, (x, low[1] - .007, z - .058), (width * .81, .018, .18))
        box(metal, (x, low[1] - .019, z - .068), (width * .63, .018, .022))
    elif part == "机械臂基座":
        # Five-sided and higher-detail round parts already belong to the joint.
        # The square bolt plates anchor the station at tabletop distance.
        for dx in (-.35, .35):
            for dy in (-.35, .35):
                box(metal, (x + dx * width, y + dy * depth, high[2] + .008),
                    (.024, .024, .018))
    elif part in {"汇合台基座", "直通等待台", "出库滚筒底座"}:
        for side in (-1, 1):
            box(dark, (x, y + side * (depth / 2 + .004), z),
                (width * .77, .025, max(.022, height * .46)))
            for offset in (-.33, .33):
                box(metal, (x + width * offset, y + side * (depth / 2 + .02), z),
                    (.065, .017, .027))
    elif part == "三层资料货架层板":
        box(dark, (x, low[1] - .004, z), (width - .04, .014, height * .62))
        for offset in (-.28, 0, .28):
            box(metal, (x + width * offset, low[1] - .012, z),
                (.13, .009, height * .36))
    elif part == "机架顶盖":
        for i in range(5):
            box(dark, (x + (i - 2) * width * .112, y, high[2] + .003),
                (.027, depth * .56, .007))
    elif part == "服务器抽屉":
        for i in range(3):
            box(metal, (x + width * (.03 + .06 * i), low[1] - .004, z),
                (.014, .010, .038))
    elif part == "回执台窄读数板":
        box(metal, (x, low[1] - .006, high[2] - .066), (width * .8, .014, .022))
        box(teal, (x - width * .22, low[1] - .010, high[2] - .16),
            (width * .34, .018, .086))
