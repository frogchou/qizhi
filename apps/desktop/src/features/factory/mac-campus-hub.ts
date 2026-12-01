import {
  Box3,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RingGeometry,
  SphereGeometry,
  Vector3,
} from "three";
import type {
  HubEquipmentOperations,
  HubEquipmentState,
} from "./mac-campus-stations";

const colors: Record<HubEquipmentState, Color> = {
  running: new Color("#34e9c4"),
  waiting: new Color("#ffbf55"),
  idle: new Color("#8b9f9d"),
};

type Surface = { color: Color; emissive: Color; intensity: number };

export function createHubEquipment(
  model: Group,
  operations: HubEquipmentOperations,
) {
  const root = new Group();
  root.visible = false;
  const stations: {
    id: string;
    state: HubEquipmentState;
    color: Color;
    surfaces: Map<MeshStandardMaterial, Surface>;
  }[] = [];
  let runner: Group | undefined;

  for (const [id, operation] of Object.entries(operations)) {
    const device = model.getObjectByName("station-" + id);
    if (!device || !operation) continue;
    const { state } = operation;
    const color = colors[state];
    const bounds = new Box3().setFromObject(device);
    const center = bounds.getCenter(new Vector3());
    const surfaces = new Map<MeshStandardMaterial, Surface>();
    let highest = bounds.min.y;
    let lens = center;
    device.traverse((part) => {
      if (!(part instanceof Mesh)) return;
      const materials = Array.isArray(part.material)
        ? part.material
        : [part.material];
      for (const material of materials) {
        if (material instanceof MeshStandardMaterial && !surfaces.has(material))
          surfaces.set(material, {
            color: material.color.clone(),
            emissive: material.emissive.clone(),
            intensity: material.emissiveIntensity,
          });
      }
      const partBounds = new Box3().setFromObject(part);
      if (partBounds.max.y > highest) {
        highest = partBounds.max.y;
        lens = partBounds.getCenter(new Vector3());
      }
    });
    stations.push({ id, state, color, surfaces });

    if (state === "running") {
      // The model already has an engraved circular track on this worktop.
      const track = new Mesh(
        new RingGeometry(1.015, 1.056, 80).rotateX(-Math.PI / 2),
        new MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.48,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      track.position.set(center.x, bounds.max.y + 0.025, center.z);
      root.add(track);
      runner = new Group();
      runner.position.copy(track.position);
      const signalGeometry = new RingGeometry(
        0.975,
        1.093,
        18,
        1,
        0,
        Math.PI / 4,
      ).rotateX(-Math.PI / 2);
      const signalMaterial = new MeshBasicMaterial({
        color,
        toneMapped: false,
      });
      const signal = new Mesh(signalGeometry, signalMaterial);
      signal.position.y = 0.008;
      const second = signal.clone();
      second.rotation.y = Math.PI;
      runner.add(signal, second);
      root.add(runner);
    } else {
      const lamp = new Mesh(
        new SphereGeometry(state === "waiting" ? 0.088 : 0.054, 12, 8),
        new MeshBasicMaterial({ color, toneMapped: false }),
      );
      lamp.position.set(lens.x, highest + 0.025, lens.z);
      root.add(lamp);
    }
  }

  let selection: string | null | undefined;
  return {
    root,
    select(station: string | null) {
      if (station === selection) return;
      selection = station;
      for (const { id, state, color, surfaces } of stations) {
        const selected = id === station;
        const signal =
          state === "waiting" ? 0.12 : state === "running" ? 0.06 : 0;
        for (const [material, original] of surfaces) {
          material.color
            .copy(original.color)
            .lerp(color, selected ? 0.38 : signal);
          material.emissive
            .copy(original.emissive)
            .lerp(color, selected ? 0.62 : signal);
          material.emissiveIntensity = selected
            ? Math.max(0.3, original.intensity * 0.4)
            : original.intensity;
        }
      }
    },
    resetMaterials() {
      for (const { surfaces } of stations)
        for (const [material, original] of surfaces) {
          material.color.copy(original.color);
          material.emissive.copy(original.emissive);
          material.emissiveIntensity = original.intensity;
        }
    },
    draw(now: number, visible: boolean, motionAllowed: boolean) {
      root.visible = visible;
      if (!visible || !runner) return false;
      runner.rotation.y = motionAllowed ? now / 740 : 0.55;
      return motionAllowed;
    },
  };
}
