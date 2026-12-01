import {
  Box3,
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PCFSoftShadowMap,
  Vector3,
  type DirectionalLight,
  type Group,
  type Scene,
  type WebGLRenderer,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { campusBuildings, type CampusBuilding } from "./mac-campus-model";

const glazing = /glass_|玻璃|天窗/;
const floor = /浅灰地坪|floor_concrete|floor_steel/;
const envelope = ["shell", "walls", "cover", "window-frame"];

export function createCampusDaylight(
  renderer: WebGLRenderer,
  scene: Scene,
  sun: DirectionalLight,
  model: Group,
  vehicles: Group,
) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  sun.castShadow = true;
  scene.add(sun.target);
  const direction = sun.position.clone();
  const shadow = sun.shadow;
  shadow.autoUpdate = false;
  shadow.mapSize.set(2048, 2048);
  shadow.radius = 2;
  shadow.intensity = 0.88;
  shadow.normalBias = 0.018;
  shadow.bias = -0.00009;

  const maskMaterial = new MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    shadowSide: DoubleSide,
  });
  const rooms = new Map<
    CampusBuilding,
    { center: Vector3; span: number; structure: Mesh[]; mask?: Mesh }
  >();
  const buildings = Object.keys(campusBuildings) as CampusBuilding[];
  model.updateMatrixWorld(true);

  function recordLighting(mesh: Mesh) {
    if (Array.isArray(mesh.material)) return;
    mesh.receiveShadow = true;
    mesh.material.shadowSide = DoubleSide;
    mesh.castShadow =
      !glazing.test(mesh.material.name) && !floor.test(mesh.material.name);
  }

  for (const building of buildings) {
    const structure: Mesh[] = [];
    const bounds = new Box3();
    for (const layer of envelope) {
      const group = model.getObjectByName(building + "-" + layer);
      if (!group) continue;
      bounds.expandByObject(group);
      group.traverse((part) => {
        if (!(part instanceof Mesh)) return;
        recordLighting(part);
        if (part.castShadow) structure.push(part);
      });
    }
    model.getObjectByName(building + "-inside")?.traverse((part) => {
      if (part instanceof Mesh) recordLighting(part);
    });
    const size = bounds.getSize(new Vector3());
    rooms.set(building, {
      center: bounds.getCenter(new Vector3()),
      span: Math.max(size.x, size.z) * 0.76 + 2,
      structure,
    });
  }
  model.getObjectByName("site")?.traverse((part) => {
    if (!(part instanceof Mesh) || Array.isArray(part.material)) return;
    part.receiveShadow = true;
    // Leave the authored ground, road paint and low beds out of the depth pass.
    part.castShadow =
      !/沥青|草坪|涂料|交通漆|浅色预制混凝土|铺石|沙盘|地被|地坪|植床|树冠/.test(
        part.material.name,
      );
  });
  vehicles.traverse((part) => {
    if (
      part instanceof Mesh &&
      !Array.isArray(part.material) &&
      !part.material.isMeshBasicMaterial
    )
      recordLighting(part);
  });

  function makeMask(structure: Mesh[]) {
    const parts = structure.map((part) => {
      const geometry = new BufferGeometry();
      const position = part.geometry.getAttribute("position");
      geometry.setAttribute("position", position.clone());
      geometry.setIndex(
        part.geometry.index?.clone() ??
          Array.from({ length: position.count }, (_, i) => i),
      );
      return geometry.applyMatrix4(part.matrixWorld);
    });
    const combined = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    if (!combined) return;
    const mask = new Mesh(combined, maskMaterial);
    mask.castShadow = true;
    scene.add(mask);
    return mask;
  }

  let active: CampusBuilding | null | undefined;
  let wasTransitioning = false;
  return {
    show(building: CampusBuilding | null, transitioning: boolean) {
      if (building !== active) {
        const old = active && rooms.get(active);
        if (old) {
          if (old.mask) old.mask.visible = false;
          for (const part of old.structure) part.castShadow = true;
        }
        active = building;
        const room = building && rooms.get(building);
        if (room) {
          room.mask ??= makeMask(room.structure);
          if (room.mask) {
            room.mask.visible = true;
            // The same envelope lights the room before and after fade-out.
            for (const part of room.structure) part.castShadow = false;
          }
        }
        const camera = shadow.camera;
        const span = room ? room.span : 54;
        const vertical = room ? room.span : 43;
        camera.left = -span;
        camera.right = span;
        camera.bottom = -vertical;
        camera.top = vertical;
        camera.near = room ? 44 : 16;
        camera.far = room ? 94 : 127;
        camera.updateProjectionMatrix();
        if (room) sun.target.position.copy(room.center);
        else sun.target.position.set(0, 0, 0);
        sun.position.copy(sun.target.position).add(direction);
        shadow.needsUpdate = true;
      }
      // Vehicles are the moving shadow casters. A fixed room has the same
      // lighting while the camera orbits, so retain its GPU-generated depth.
      if (!building || transitioning || wasTransitioning)
        shadow.needsUpdate = true;
      wasTransitioning = transitioning;
    },
    close() {
      for (const room of rooms.values()) {
        room.mask?.removeFromParent();
        room.mask?.geometry.dispose();
      }
      scene.remove(sun.target);
      maskMaterial.dispose();
      shadow.dispose();
    },
  };
}
