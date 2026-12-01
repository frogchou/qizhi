"""Bake foliage card bounds beside the campus GLB after exporting the Blender scene."""

import gzip
import json
import struct
from collections import defaultdict
from pathlib import Path

ASSETS = Path(__file__).resolve().parents[1] / "src/features/factory/campus-assets"


def glb_data(blob, document, binary_offset, accessor_index):
    accessor = document["accessors"][accessor_index]
    view = document["bufferViews"][accessor["bufferView"]]
    start = binary_offset + view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    fmt = {5126: "<3f", 5125: "<I", 5123: "<H", 5121: "<B"}[accessor["componentType"]]
    size = accessor["count"] * struct.calcsize(fmt)
    return list(struct.iter_unpack(fmt, blob[start : start + size]))


def crown_bounds(vertices, triangles):
    parent = list(range(len(vertices)))

    def root(index):
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    # The exporter duplicates positions where normals or texture coordinates split.
    unique_vertices = {}
    for i, position in enumerate(vertices):
        key = tuple(round(component, 4) for component in position)
        previous = unique_vertices.setdefault(key, i)
        parent[i] = root(previous)
    for i in range(0, len(triangles), 3):
        a, b, c = (entry[0] for entry in triangles[i : i + 3])
        parent[root(b)] = root(a)
        parent[root(c)] = root(a)

    components = defaultdict(list)
    for i in unique_vertices.values():
        components[root(i)].append(vertices[i])
    for part in components.values():
        if len(part) < 8:
            continue
        axes = list(zip(*part))
        lows = [min(axis) for axis in axes]
        highs = [max(axis) for axis in axes]
        size = [high - low for low, high in zip(lows, highs)]
        if min(size) < 0.2:
            continue
        center = [(low + high) / 2 for low, high in zip(lows, highs)]
        yield [round(value, 3) for value in center + size]


def build():
    blob = gzip.decompress((ASSETS / "campus.glb.gz").read_bytes())
    end = 20 + struct.unpack_from("<I", blob, 12)[0]
    document = json.loads(blob[20:end])
    crowns = []
    for node in document["nodes"]:
        if " · 树冠 · " not in node.get("name", ""):
            continue
        for primitive in document["meshes"][node["mesh"]]["primitives"]:
            vertices = glb_data(blob, document, end + 8, primitive["attributes"]["POSITION"])
            triangles = glb_data(blob, document, end + 8, primitive["indices"])
            crowns.extend(crown_bounds(vertices, triangles))
    (ASSETS / "canopies.json").write_text(
        "[\n" + ",\n".join(f"  {json.dumps(crown)}" for crown in crowns) + "\n]\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    build()
