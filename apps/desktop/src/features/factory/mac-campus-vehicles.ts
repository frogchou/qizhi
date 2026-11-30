import {
  Group,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  Vector3,
  type Camera,
  type CurvePath,
  type Raycaster,
} from "three";
import { showcaseRouteId } from "./mac-campus-showcase";
import type { CampusTrafficGroup } from "./mac-campus-traffic";

export type TrafficPoint = { id: string; x: number; y: number };

export function campusVehicleProgress(elapsed: number, length: number) {
  // The vehicle root starts and ends one half car-length from the threshold.
  const inset = 1.25;
  const speed = 3.4;
  const driveSeconds = (length - inset * 2) / speed;
  const lapSeconds = driveSeconds + 0.7;
  return (
    (inset + Math.min(elapsed % lapSeconds, driveSeconds) * speed) / length
  );
}

export function createCampusVehicles(
  template: Group,
  groups: readonly CampusTrafficGroup[],
  paths: ReadonlyMap<string, CurvePath<Vector3>>,
) {
  const root = new Group();
  const locate = new Vector3();
  const selectedRing = new Mesh(
    new RingGeometry(1.46, 1.59, 36),
    new MeshBasicMaterial({ color: "#008a77" }),
  );
  selectedRing.rotation.x = -Math.PI / 2;
  root.add(selectedRing);
  const vehicles = groups.map((group) => {
    const mesh = template.clone();
    root.add(mesh);
    const path = paths.get(group.id);
    if (group.stop) {
      mesh.position.fromArray(group.stop.position);
      mesh.position.y = 0.035;
      mesh.rotation.y = group.stop.heading;
    }
    return { group, mesh, path };
  });
  let selected: string | null = null;
  let elapsed = 0;
  let previous: number | null = null;

  return {
    root,
    update(visible: readonly CampusTrafficGroup[], active: string | null) {
      selected = active;
      for (const { group, mesh } of vehicles) {
        mesh.visible = visible.includes(group);
      }
    },
    draw(now: number, animate: boolean, showcaseProgress?: number) {
      if (animate && previous !== null) {
        elapsed += Math.min(now - previous, 100) / 1000;
      }
      previous = animate ? now : null;
      selectedRing.visible = false;
      for (const { group, mesh, path } of vehicles) {
        if (!mesh.visible) continue;
        if (path) {
          const progress =
            group.id === showcaseRouteId && showcaseProgress !== undefined
              ? showcaseProgress
              : campusVehicleProgress(elapsed, path.getLength());
          mesh.position.copy(path.getPoint(progress));
          mesh.position.y = 0.035;
          const forward = path.getTangent(progress);
          mesh.rotation.y = Math.atan2(-forward.z, forward.x);
        }
        if (group.id === selected) {
          selectedRing.visible = true;
          selectedRing.position.set(mesh.position.x, 0.1, mesh.position.z);
        }
      }
    },
    points(camera: Camera): TrafficPoint[] {
      const point = (id: string, mesh: Group) => {
        // The box sits behind the vehicle root along its local -X axis.
        locate
          .set(-0.71, 0.99, 0)
          .applyMatrix4(mesh.matrixWorld)
          .project(camera);
        return { id, x: (locate.x + 1) * 50, y: (1 - locate.y) * 50 };
      };
      return vehicles
        .filter(({ mesh }) => mesh.visible)
        .map(({ group, mesh }) => point(group.id, mesh));
    },
    pick(ray: Raycaster) {
      const hit = ray.intersectObjects(
        vehicles.map(({ mesh }) => mesh).filter((mesh) => mesh.visible),
        true,
      )[0];
      let object = hit?.object;
      while (object?.parent && object.parent !== root) object = object.parent;
      const group = vehicles.find(({ mesh }) => mesh === object)?.group;
      if (group && hit) return { id: group.id, distance: hit.distance };
    },
  };
}
