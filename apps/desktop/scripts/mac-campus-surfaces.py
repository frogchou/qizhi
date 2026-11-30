"""World-scale surface UVs and material textures for the macOS campus."""
import struct
import zlib

import numpy as np


SURFACES = {
    "asphalt": (2.1, ("沥青",)),
    "facade": (2.1, ("concrete_warm",)),
    "oak": (0.65, ("椅面与木质台面", "防腐木", "木格", "座椅木")),
    "stone": (2.4, ("concrete", "混凝土", "石灰岩", "铺石", "地坪", "温灰")),
    "grass": (1.8, ("园区草坪", "林下覆盖", "植床")),
    "roof": (1.6, ("协作屋顶",)),
    "metal": (0.75, ("panel_silver", "floor_steel", "frame_graphite", "货斗", "铝板", "金属", "槽钢")),
    "paint": (0.85, ("牌面", "plaque", "warm_ivory", "货箱", "车头", "暖白涂装", "desk_sand")),
    "rubber": (0.38, ("轮胎",)),
}


def add_surface(mesh, material):
    name = material.name
    for family, (scale, words) in SURFACES.items():
        if not any(word in name for word in words):
            continue
        material["campusSurface"] = family
        uv = mesh.uv_layers.new(name="Surface").uv
        for face in mesh.polygons:
            axis = max(range(3), key=lambda component: abs(face.normal[component]))
            u, v = ((1, 2), (0, 2), (0, 1))[axis]
            if family == "oak":
                u, v = v, u
            for loop in face.loop_indices:
                point = mesh.vertices[mesh.loops[loop].vertex_index].co
                uv[loop].vector = (point[u] / scale, point[v] / scale)
        return


def png(path, pixels):
    pixels = np.ascontiguousarray(np.clip(np.rint(pixels * 255), 0, 255), dtype=np.uint8)
    height, width = pixels.shape[:2]
    rgb = pixels.ndim == 3

    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))

    rows = b"".join(b"\0" + row.tobytes() for row in pixels)
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2 if rgb else 0, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows, 8))
        + chunk(b"IEND", b"")
    )


def write_surfaces(directory):
    size = 192
    rng = np.random.default_rng(20261129)
    frequencies = np.fft.fftfreq(size)
    u, v = np.meshgrid(frequencies, frequencies)
    spectrum = np.fft.fft2(rng.standard_normal((size, size)))

    def grain(x, y):
        data = np.fft.ifft2(spectrum * np.exp(-((u * x) ** 2 + (v * y) ** 2))).real
        return np.clip(data / data.std(), -2.5, 2.5)

    fine, grit, clouds, lines = grain(1.8, 1.8), grain(6, 6), grain(35, 28), grain(27, 1.6)
    values = {
        "grass": 0.93 + fine * 0.041 + grit * 0.029 + clouds * 0.044,
        "metal": 0.96 + lines * 0.045 + clouds * 0.012,
        "paint": 0.97 + fine * 0.016 + clouds * 0.025,
        "rubber": 0.92 + fine * 0.023 + grit * 0.052 + lines * 0.018,
    }
    for name, lightness in values.items():
        png(directory / (name + ".png"), lightness)
