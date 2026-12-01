import {
  BoxGeometry,
  Float32BufferAttribute,
  Color,
  CylinderGeometry,
  DoubleSide,
  FogExp2,
  Group,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  MathUtils,
  Object3D,
  PlaneGeometry,
  type MeshStandardMaterialParameters,
  type Texture,
} from "three";
import canopies from "./campus-assets/canopies.json";
import layout from "./campus-assets/layout.json";

export const campusHaze = new FogExp2("#82968b", 0.00225);

function fieldNoise(x: number, z: number) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const u = smooth(x - ix);
  const v = smooth(z - iz);
  const lattice = (a: number, b: number) => {
    const hash =
      Math.imul(a ^ 0x4a3, 0x27d4eb2d) ^ Math.imul(b ^ 0x92d, 0x165667b1);
    return (Math.imul(hash ^ (hash >>> 15), 0x45d9f3b) >>> 0) / 4294967295;
  };
  return MathUtils.lerp(
    MathUtils.lerp(lattice(ix, iz), lattice(ix + 1, iz), u),
    MathUtils.lerp(lattice(ix, iz + 1), lattice(ix + 1, iz + 1), u),
    v,
  );
}

function distanceFromCampus(x: number, z: number) {
  return Math.max(Math.abs(x) - 42, Math.abs(z) - 29, 0);
}

function elevation(x: number, z: number) {
  const blend = MathUtils.smoothstep(distanceFromCampus(x, z), 31, 110);
  return -0.019 + blend * (fieldNoise(x / 76, z / 58) * 6 - 2.7);
}

// Sparse meadows between the distant tree belts. Coordinates are in metres.
const meadows = [
  { x: -53, z: -58, width: 33, depth: 18, slope: 0.2 },
  { x: 41, z: -71, width: 30, depth: 23, slope: -0.38 },
  { x: -13, z: -113, width: 55, depth: 29, slope: 0.12 },
  { x: 96, z: 12, width: 24, depth: 41, slope: 0.1 },
  { x: -84, z: 52, width: 28, depth: 43, slope: -0.3 },
];

export function createCampusLandscape(
  grass: Texture,
  field: Texture,
  asphalt: MeshStandardMaterialParameters,
  leaves: Texture,
  detailedCanopy: Texture,
) {
  const site = new Group();
  const ground = new PlaneGeometry(1040, 1040, 128, 128).rotateX(-Math.PI / 2);
  const points = ground.attributes.position;
  const uv = ground.attributes.uv;
  const colors: number[] = [];
  const color = new Color();
  const coolGrass = new Color("#acbf9e");
  const sunlitGrass = new Color("#e6e6bd");
  const dryGrass = new Color("#edcf91");
  const distantGrass = new Color("#bdcbae");
  // Keep more vertices around the roads and less in the far background.
  const concentrate = (metres: number) =>
    metres * (0.23 + 0.77 * (metres / 520) ** 2);
  for (let i = 0; i < points.count; i++) {
    const x = concentrate(points.getX(i));
    const z = concentrate(points.getZ(i));
    const broad = fieldNoise(x / 17, z / 20);
    const patch = fieldNoise(x / 6 + 41, z / 7 - 31);
    points.setXYZ(i, x, elevation(x, z), z);
    // Distort the repeat gently on the vertices, with one grass texture sample.
    uv.setXY(
      i,
      (x * 0.96 + z * 0.28) / 4.3 + broad * 0.55,
      (z * 0.96 - x * 0.28) / 4.3 + patch * 0.27,
    );
    color.copy(coolGrass).lerp(sunlitGrass, broad * 0.58 + patch * 0.42);
    let meadow = 0;
    for (const field of meadows) {
      const dx = x - field.x + (patch - 0.5) * 9;
      const dz = z - field.z + field.slope * dx;
      const edge =
        Math.abs(dx / field.width) ** 4 + Math.abs(dz / field.depth) ** 4;
      meadow = Math.max(meadow, 1 - MathUtils.smoothstep(edge, 0.68, 1.14));
    }
    color.lerp(
      dryGrass,
      meadow *
        (0.7 + broad * 0.28) *
        MathUtils.smoothstep(distanceFromCampus(x, z), 3, 15),
    );
    color.lerp(
      distantGrass,
      MathUtils.smoothstep(Math.hypot(x, z), 125, 280) * 0.52,
    );
    colors.push(color.r, color.g, color.b);
  }
  // Keep the road shoulder and the campus at their authored elevations.
  ground.computeVertexNormals();
  ground.setAttribute("color", new Float32BufferAttribute(colors, 3));
  const terrain = new Mesh(
    ground,
    new MeshStandardMaterial({ map: field, vertexColors: true, roughness: 1 }),
  );
  terrain.name = "landscape-ground";
  terrain.receiveShadow = true;
  site.add(terrain);

  const [entranceX, , entranceZ] = layout.roads["南入口 中心线"][0];
  const extension = new Group();
  extension.name = "landscape-access";
  const access = new PlaneGeometry(4.2, 50).rotateX(-Math.PI / 2);
  const accessUV = access.attributes.uv;
  for (let i = 0; i < accessUV.count; i++) {
    accessUV.setXY(
      i,
      (entranceX + access.attributes.position.getX(i)) / 2.1,
      -(entranceZ + 24.96 + access.attributes.position.getZ(i)) / 2.1,
    );
  }
  const road = new Mesh(access, new MeshStandardMaterial(asphalt));
  road.position.set(entranceX, 0.017, entranceZ + 24.96);
  extension.add(road);
  const paint = new MeshStandardMaterial({ color: "#d2c9a9", roughness: 0.95 });
  for (const x of [entranceX - 1.84, entranceX + 1.84]) {
    const stripe = new Mesh(
      new PlaneGeometry(0.055, 50).rotateX(-Math.PI / 2),
      paint,
    );
    stripe.position.set(x, 0.019, road.position.z);
    extension.add(stripe);
  }
  const curbMaterial = new MeshStandardMaterial({
    color: "#c8c4b7",
    roughness: 0.88,
  });
  curbMaterial.name = "浅色预制混凝土";
  curbMaterial.userData.campusSurface = "stone";
  const curbs = new InstancedMesh(
    new BoxGeometry(0.13, 0.093, 0.63),
    curbMaterial,
    26,
  );
  const curb = new Object3D();
  for (let i = 0; i < curbs.count; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    curb.position.set(
      entranceX + side * 2.17,
      0.026,
      entranceZ + 0.34 + Math.floor(i / 2) * 0.65,
    );
    curb.updateMatrix();
    curbs.setMatrixAt(i, curb.matrix);
  }
  extension.add(curbs);
  site.add(extension);

  let state = 619365;
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const outer = [
    { x: -24.8, z: 40, height: 16.5, size: 12.1 },
    { x: 45.0, z: 30.5, height: 7.8, size: 5.75 },
  ];
  const shrubs = [
    [-34, 13.3],
    [-31.8, 13.4],
    [-29.8, 13.6],
    [-24.1, 15.2],
    [-7.5, 13.5],
    [-6.1, 13.9],
    [-4.9, 14.1],
    [4.8, 13.9],
    [17.4, 15.0],
    [18.8, 15.5],
    [20.0, 15.7],
    [27.5, 25.7],
    [29.2, 26.3],
    [30.3, 26.1],
    [42.7, 24.5],
    [44.3, 24.0],
    [-28.6, 31.6],
    [-26.8, 32.0],
  ];
  const groves = [
    { x: -46, z: -37, width: 36, depth: 10 },
    { x: 13, z: -37, width: 22, depth: 9 },
    { x: 64, z: -52, width: 19, depth: 24 },
    { x: -4, z: -108, width: 52, depth: 19 },
    { x: -51, z: -173, width: 63, depth: 17 },
    { x: 80, z: -159, width: 41, depth: 23 },
    { x: -102, z: 5, width: 31, depth: 47 },
    { x: 116, z: 44, width: 25, depth: 44 },
  ];
  // Bring the grove behind the service road closer so separated foliage
  // silhouettes close the horizon without filling the site with more trees.
  for (let i = 0; i < 36; i++) {
    const x = -72 + i * 4.2 + (random() - 0.5) * 2.9;
    const z = -34 - random() * 12 - 6 * Math.sin(x * 0.046) ** 2;
    const height = 4.7 + random() * 4.4;
    outer.push({ x, z, height, size: height * (0.71 + random() * 0.27) });
  }
  for (let i = 0; i < 74; i++) {
    const grove = groves[i % groves.length];
    const angle = random() * 2 * Math.PI;
    const radius = Math.sqrt(random());
    const x = grove.x + Math.cos(angle) * radius * grove.width;
    const z = grove.z + Math.sin(angle) * radius * grove.depth;
    if (distanceFromCampus(x, z) < 4) continue;
    if (Math.abs(x - entranceX) < 8 && z > 26 && z < 78) continue;
    const height = 2.9 + random() * 4.2;
    const size = height * (0.57 + random() * 0.41);
    outer.push({ x, z, height, size });
  }
  const stem = new InstancedMesh(
    new CylinderGeometry(0.038, 0.11, 1, 5, 1, true),
    new MeshStandardMaterial({ color: "#675644", roughness: 1 }),
    outer.length,
  );
  stem.name = "landscape-trunks";
  stem.castShadow = true;
  stem.receiveShadow = true;
  const foliageGeometry = new PlaneGeometry();
  function foliageBatch(map: Texture, count: number) {
    const mesh = new InstancedMesh(
      foliageGeometry,
      new MeshStandardMaterial({
        map,
        alphaTest: 0.46,
        alphaToCoverage: true,
        emissive: "#1d2b18",
        emissiveIntensity: 0.03,
        side: DoubleSide,
        forceSinglePass: true,
        roughness: 0.97,
      }),
      count,
    );
    mesh.count = 0;
    mesh.castShadow = true;
    return mesh;
  }
  const distant = foliageBatch(leaves, (outer.length - 2) * 2);
  const detailed = foliageBatch(
    detailedCanopy,
    canopies.length * 3 + 8 + shrubs.length * 2,
  );
  const transform = new Object3D();
  const ink = new Color();
  const pale = new Color("#d7dfad");
  const deep = new Color("#74895c");
  const photoDeep = new Color("#acb999");
  const photoLight = new Color("#f8f9ec");
  function crown(
    foliage: InstancedMesh,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    planes: number,
  ) {
    const angle = random() * Math.PI;
    for (let i = 0; i < planes; i++) {
      transform.position.set(
        x + (random() - 0.5) * w * 0.24,
        y,
        z + (random() - 0.5) * d * 0.24,
      );
      transform.rotation.set(
        (random() - 0.5) * 0.45,
        angle + (i * Math.PI) / planes,
        (random() - 0.5) * 0.39,
      );
      transform.scale.set((i % 2 ? d : w) * 1.44, h * 1.48, 1);
      transform.updateMatrix();
      const index = foliage.count++;
      foliage.setMatrixAt(index, transform.matrix);
      foliage.setColorAt(
        index,
        ink
          .copy(foliage === detailed ? photoDeep : deep)
          .lerp(
            foliage === detailed ? photoLight : pale,
            0.27 + random() * 0.73,
          ),
      );
    }
  }
  for (const [x, y, z, w, h, d] of canopies)
    crown(detailed, x, y, z, w, h, d, 3);
  outer.forEach(({ x, z, height, size }, i) => {
    const y = elevation(x, z);
    transform.position.set(x, y + height * 0.36, z);
    transform.rotation.set(0, 0, 0);
    transform.scale.set(height * 0.36, height * 0.72, height * 0.36);
    // The first authored tree sits on the entrance tour's camera axis. Cull
    // that foreground crown rather than moving the road, camera or campus.
    if (i === 0) transform.scale.setScalar(0);
    transform.updateMatrix();
    stem.setMatrixAt(i, transform.matrix);
    if (i === 0) return;
    crown(
      i < 2 ? detailed : distant,
      x,
      y + height * 0.72,
      z,
      size,
      height * 0.65,
      size,
      i < 2 ? 3 : 2,
    );
  });
  for (const [x, z] of shrubs) {
    const size = 0.65 + random() * 0.58;
    crown(
      detailed,
      x,
      elevation(x, z) + size * 0.31,
      z,
      size * 1.38,
      size * 0.78,
      size,
      2,
    );
  }
  site.add(stem, distant, detailed);

  const shoulder = new Mesh(
    new BoxGeometry(5.04, 0.096, 50),
    new MeshStandardMaterial({ map: grass, color: "#999577", roughness: 1 }),
  );
  shoulder.position.set(entranceX, -0.046, road.position.z);
  extension.add(shoulder);
  extension.traverse((part) => {
    if (part instanceof Mesh) part.receiveShadow = true;
  });
  return site;
}
