import {
  ACESFilmicToneMapping,
  Box3,
  BoxGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  InstancedMesh,
  Material,
  Matrix4,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  Raycaster,
  Scene,
  Shape,
  ShapeGeometry,
  Spherical,
  SRGBColorSpace,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  type CurvePath,
  type Object3D,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import campusUrl from "./campus-assets/campus.glb.gz?url";
import cartUrl from "./campus-assets/cart.glb.gz?url";
import layout from "./campus-assets/layout.json";
import {
  campusBuildings,
  type CampusBuilding,
  type CampusRoute,
} from "./mac-campus-model";

import {
  campusLane,
  campusTrafficLayout,
  type CampusTrafficGroup,
} from "./mac-campus-traffic";
import { showcaseShot, type ShowcaseStage } from "./mac-campus-showcase";
import { loadCampusSurfaces } from "./mac-campus-surfaces";
import { campusHaze, createCampusLandscape } from "./mac-campus-landscape";
import { createHubEquipment } from "./mac-campus-hub";
import { createCampusDaylight } from "./mac-campus-daylight";
import {
  campusStations,
  type HubEquipmentOperations,
} from "./mac-campus-stations";
import { createCampusVehicles, type TrafficPoint } from "./mac-campus-vehicles";

type Building = CampusBuilding | null;
export type CampusLabels = Record<string, { x: number; y: number }>;
type Pose = { target: Vector3; orbit: Spherical; width: number };
type Layer = {
  root: Object3D;
  alpha: number;
  materials: {
    display: Material;
    original: Material;
    wallColor?: Color;
    paneOpacity?: number;
  }[];
};
type Transition = {
  start: number;
  from: Pose;
  to: Pose;
  alphas: number[];
};

const keys = Object.keys(campusBuildings) as CampusBuilding[];
const cutawayWallOpacity = 0.32;
const visibleLobbyInteriors = new Set(["hub-inside", "intake-inside"]);
const cutawayWallTint = new Color("#c5dce0");
const damp = (n: number) => MathUtils.smoothstep(n, 0, 1);

function preset(building: Building): Pose {
  if (!building) {
    return {
      target: new Vector3(1.6, 0.85, 1.5),
      orbit: new Spherical(58, 1.2, -0.18),
      width: 104,
    };
  }
  if (building === "hub") {
    return {
      target: new Vector3(0, 0.85, -0.4),
      orbit: new Spherical(17, 1.02, 0.43),
      width: 14.8,
    };
  }
  const shot = layout.cameras[building ?? "overview"];
  const position = new Vector3().fromArray(shot.position);
  const forward = new Vector3().fromArray(shot.target).sub(position);
  const height = building ? campusBuildings[building].position[1] * 0.27 : 0;
  // The exported target gives the look direction. Place the orbit pivot
  // where that ray meets the visible floor or interior, away from the camera.
  const target = position
    .clone()
    .addScaledVector(forward, (height - position.y) / forward.y);
  return {
    target,
    orbit: new Spherical().setFromVector3(position.sub(target)),
    width: shot.width,
  };
}

function interpolate(from: Pose, to: Pose, t: number): Pose {
  const angle =
    MathUtils.euclideanModulo(
      to.orbit.theta - from.orbit.theta + Math.PI,
      2 * Math.PI,
    ) - Math.PI;
  return {
    target: from.target.clone().lerp(to.target, t),
    orbit: new Spherical(
      MathUtils.lerp(from.orbit.radius, to.orbit.radius, t),
      MathUtils.lerp(from.orbit.phi, to.orbit.phi, t),
      from.orbit.theta + angle * t,
    ),
    width: MathUtils.lerp(from.width, to.width, t),
  };
}

function layersFor(model: Group): Layer[] {
  return model.children.map((root) => {
    const materialGroups = new Map<Object3D, Map<Material, Material>>();
    const clone = (mat: Material, scope: Object3D) => {
      let materials = materialGroups.get(scope);
      if (!materials) {
        materials = new Map<Material, Material>();
        materialGroups.set(scope, materials);
      }
      let display = materials.get(mat);
      if (!display) {
        display = mat.clone();
        materials.set(mat, display);
      }
      return display;
    };
    root.traverse((obj) => {
      if (obj instanceof Mesh) {
        // Hub stations share materials in the asset. Give each device an
        // independent copy so selecting one cannot color its neighbors.
        const scope =
          root.name === "hub-inside" && obj.parent?.name.startsWith("station-")
            ? obj.parent
            : root;
        obj.material = Array.isArray(obj.material)
          ? obj.material.map((material) => clone(material, scope))
          : clone(obj.material, scope);
      }
    });
    return {
      root,
      alpha: 1,
      materials: [...materialGroups.values()].flatMap((materials) =>
        [...materials].map(([original, display]) => {
          const paneOpacity =
            (root.name === "hub-cover" || root.name === "intake-cover") &&
            /^glass_/.test(display.name)
              ? 0.42
              : undefined;
          if (paneOpacity !== undefined) {
            display.opacity = paneOpacity;
            display.transparent = true;
            display.depthWrite = false;
          }
          return { original, display, paneOpacity };
        }),
      ),
    };
  });
}

function fade(layer: Layer, alpha: number) {
  if (layer.alpha === alpha) return;
  layer.alpha = alpha;
  layer.root.visible = alpha > 0.002;
  for (const { display, original, wallColor, paneOpacity } of layer.materials) {
    if (wallColor && display instanceof MeshStandardMaterial) {
      display.color
        .copy(wallColor)
        .lerp(cutawayWallTint, (1 - alpha) / (1 - cutawayWallOpacity));
    }
    const transparent =
      paneOpacity !== undefined || original.transparent || alpha < 1;
    if (display.transparent !== transparent) {
      display.transparent = transparent;
      display.needsUpdate = true;
    }
    display.depthWrite =
      paneOpacity === undefined && alpha === 1 && original.depthWrite;
    display.opacity = (paneOpacity ?? original.opacity) * alpha;
  }
}

function visibleIn(name: string, building: Building): number {
  if (name === "hub-window-frame" && building === "hub") return 0;
  if (name === "sample-carts" || name === building + "-cover") return 0;
  if (name === building + "-walls") return cutawayWallOpacity;
  return Number(
    !name.endsWith("-inside") ||
      name === building + "-inside" ||
      visibleLobbyInteriors.has(name),
  );
}

async function loadModel(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error("园区模型无法读取");
  // The asset protocol serves raw gzip, while HTTP may decode it for us.
  const body = response.headers.get("Content-Encoding")?.includes("gzip")
    ? response.body
    : response.body.pipeThrough(new DecompressionStream("gzip"));
  return (
    await new GLTFLoader().parseAsync(
      await new Response(body).arrayBuffer(),
      "",
    )
  ).scene;
}

function release(object: Object3D) {
  object.traverse((part) => {
    if (!(part instanceof Mesh)) return;
    if (part instanceof InstancedMesh) part.dispose();
    part.geometry.dispose();
    for (const mat of Array.isArray(part.material)
      ? part.material
      : [part.material])
      mat.dispose();
  });
}

function routeLayer(path: CurvePath<Vector3>, rework: boolean) {
  const group = new Group();
  const length = path.getLength();
  const material = new MeshBasicMaterial({
    color: rework ? "#ad8adb" : "#37c9ff",
    toneMapped: false,
    transparent: true,
    depthWrite: false,
  });
  group.add(
    new Mesh(new TubeGeometry(path, Math.ceil(length * 4), 0.075, 5), material),
  );
  const shape = new Shape();
  shape.moveTo(0.58, 0);
  shape.lineTo(-0.42, 0.3);
  shape.lineTo(-0.22, 0);
  shape.lineTo(-0.42, -0.3);
  shape.closePath();
  const arrowGeometry = new ShapeGeometry(shape).rotateX(-Math.PI / 2);
  const intervals = Math.max(1, Math.ceil((length - 2) / 4.8));
  for (let i = 0; i <= intervals; i++) {
    const distance = 1 + (i * (length - 2)) / intervals;
    const progress = distance / length;
    const arrow = new Mesh(arrowGeometry, material);
    const forward = path.getTangent(progress);
    arrow.position.copy(path.getPoint(progress));
    arrow.position.y += 0.1;
    arrow.rotation.y = Math.atan2(-forward.z, forward.x);
    group.add(arrow);
  }
  return { group, material };
}

export function createCampusScene(
  host: HTMLDivElement,
  onLabels: (labels: CampusLabels) => void,
  onMotion: (moving: boolean) => void,
  onTraffic: (points: TrafficPoint[]) => void,
  onShowcaseStage: (stage: ShowcaseStage) => void,
) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.14;
  renderer.domElement.setAttribute("aria-hidden", "true");
  host.append(renderer.domElement);

  const scene = new Scene();
  scene.background = new Color("#a9c1ce");
  const sun = new DirectionalLight("#fff0d2", 4.4);
  sun.position.set(-30, 47, 40);
  scene.add(new HemisphereLight("#b7d4f2", "#6f6250", 0.42), sun);
  const hubLobbyLight = new PointLight("#ffd1a1", 14, 8.5);
  hubLobbyLight.position.set(0, 2.76, 2.45);
  const receptionLight = new PointLight("#ffd6a9", 9, 6.2);
  receptionLight.position.set(-25.75, 2.2, 3.1);
  scene.add(hubLobbyLight, receptionLight);
  const camera = new PerspectiveCamera(39, 1, 0.15, 790);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enabled = false;
  controls.minPolarAngle = Math.PI * 0.12;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.9;

  const routes = new Group();
  const paths = new Map<string, CurvePath<Vector3>>();
  const routeLayers = new Map<string, ReturnType<typeof routeLayer>>();
  function addRoute(id: string, route: CampusRoute) {
    if (routeLayers.has(id)) return;
    const path = campusLane(route);
    const layer = routeLayer(path, route[0] === "output");
    layer.group.visible = false;
    paths.set(id, path);
    routeLayers.set(id, layer);
    routes.add(layer.group);
  }
  for (const { id, route } of campusTrafficLayout)
    if (route) addRoute(id, route);
  scene.add(routes);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const loadController = new AbortController();
  let model: Group | null = null;
  let surfaces: Awaited<ReturnType<typeof loadCampusSurfaces>> | null = null;
  let traffic: ReturnType<typeof createCampusVehicles> | null = null;
  let hub: ReturnType<typeof createHubEquipment> | null = null;
  let hubState = "";
  let daylight: ReturnType<typeof createCampusDaylight>;
  let movingVehicles = false;
  let trafficPaused = false;
  let animationTimer = 0;
  let hubWarmup = 0;
  let hubWarmed = false;
  const viewProjection = new Matrix4();
  const previousProjection = new Matrix4();
  let previousBuilding: Building | undefined;
  const stationAnchors = new Map<string, Vector3>();
  let layers: Layer[] = [];
  let building: Building = null;
  let transition: Transition | null = null;
  let overview = preset(null);
  let tour: { id: string; start: number; stage: ShowcaseStage } | null = null;
  let focalDistance = overview.orbit.radius;
  let width = overview.width,
    pixelWidth = 0,
    pixelHeight = 0;
  let frame = 0;
  let closed = false;
  let configured = false;

  function apply(pose: Pose) {
    controls.target.copy(pose.target);
    camera.position.setFromSpherical(pose.orbit).add(pose.target);
    camera.lookAt(pose.target);
    focalDistance = pose.orbit.radius;
    controls.minDistance = focalDistance * 0.28;
    controls.maxDistance = focalDistance * 1.54;
    width = pose.width;
  }

  function snapshot(): Pose {
    return {
      target: controls.target.clone(),
      orbit: new Spherical().setFromVector3(
        camera.position.clone().sub(controls.target),
      ),
      width:
        width * (camera.position.distanceTo(controls.target) / focalDistance),
    };
  }

  function redraw() {
    if (!frame && !closed && model) frame = requestAnimationFrame(draw);
  }

  function warmHubFade() {
    if (
      closed ||
      building ||
      transition ||
      tour?.stage === "cart" ||
      document.hidden
    )
      return;
    const cutaway = new Group();
    const room = new Group();
    const originals = new Map<Material, boolean>();
    for (const layer of layers) {
      const name = layer.root.name;
      if (
        name !== "hub-inside" &&
        name !== "hub-cover" &&
        name !== "hub-walls" &&
        name !== "hub-window-frame"
      )
        continue;
      const proxy = layer.root.clone();
      proxy.visible = true;
      (name === "hub-inside" ? room : cutaway).add(proxy);
      for (const { display } of layer.materials)
        originals.set(display, display.transparent);
    }
    try {
      for (const material of originals.keys()) material.transparent = true;
      renderer.compile(cutaway, camera, scene);
      renderer.compile(room, camera, scene);
      room.traverse((object) => {
        if (object instanceof Mesh)
          for (const material of Array.isArray(object.material)
            ? object.material
            : [object.material])
            material.transparent = false;
      });
      renderer.compile(room, camera, scene);
    } finally {
      for (const [material, transparent] of originals) {
        material.transparent = transparent;
        material.needsUpdate = true;
      }
    }
  }

  function finish(pose: Pose) {
    apply(pose);
    layers.forEach((layer) =>
      fade(layer, visibleIn(layer.root.name, building)),
    );
    transition = null;
    routes.visible = !building;
    if (traffic) traffic.root.visible = !building;
    controls.enabled = !tour || tour.stage === "hub";
    controls.update();
    onMotion(false);
  }

  function draw(now: number) {
    frame = 0;
    window.clearTimeout(animationTimer);
    if (closed || !model) return;
    if (transition) {
      const { start, from, to, alphas } = transition;
      const t = (now - start) / 720;
      if (t >= 1 || reducedMotion.matches) finish(to);
      else {
        apply(interpolate(from, to, damp(t)));
        layers.forEach((layer, i) => {
          const name = layer.root.name;
          const destination = visibleIn(name, building);
          const p =
            building &&
            (name === building + "-cover" ||
              name === building + "-window-frame")
              ? (t - 0.12) / 0.69
              : destination === 0 && !name.endsWith("-inside")
                ? (t - 0.37) / 0.63
                : t;
          fade(layer, MathUtils.lerp(alphas[i], destination, damp(p)));
        });
        redraw();
      }
    }
    const tourLane = tour ? paths.get(tour.id) : undefined;
    const tourFrame =
      tour && tourLane && !building && !transition
        ? showcaseShot(
            now - tour.start,
            tourLane,
            reducedMotion.matches,
            tour.id === "intake-hub",
          )
        : undefined;
    if (tour && tourFrame) {
      apply(tourFrame.pose);
      if (tourFrame.stage !== tour.stage) {
        tour.stage = tourFrame.stage;
        onShowcaseStage(tour.stage);
      }
    }
    const w = host.clientWidth,
      h = host.clientHeight;
    if (w < 1 || h < 1) return;
    if (w !== pixelWidth || h !== pixelHeight) {
      renderer.setSize(w, h, false);
      pixelWidth = w;
      pixelHeight = h;
    }
    const aspect = w / h;
    const half = 0.5 * width * Math.max(1, aspect / 1.56);
    camera.aspect = aspect;
    camera.fov = MathUtils.radToDeg(
      2 * Math.atan(half / (aspect * focalDistance)),
    );
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const overviewVisible = !building && !transition;
    const motionAllowed = !reducedMotion.matches && !document.hidden;
    const animateTraffic =
      overviewVisible &&
      !tour &&
      movingVehicles &&
      !trafficPaused &&
      motionAllowed;
    traffic?.draw(
      now,
      animateTraffic,
      tourFrame && tour
        ? { id: tour.id, progress: tourFrame.progress }
        : undefined,
    );
    const animateHub = hub?.draw(
      now,
      building === "hub" && !transition,
      motionAllowed,
    );
    daylight?.show(building, Boolean(transition));
    renderer.render(scene, camera);
    // Compile the first room's fade variants after the overview is visible.
    if (overviewVisible && !hubWarmed && surfaces && !document.hidden) {
      hubWarmed = true;
      hubWarmup = window.setTimeout(warmHubFade, 280);
    }
    if (overviewVisible && !tour && traffic) onTraffic(traffic.points(camera));
    // Reprojection of moving labels stays out of React. The building labels
    // only change when the camera changes.
    viewProjection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    if (
      !transition &&
      (!tour || building) &&
      (building !== previousBuilding ||
        !viewProjection.equals(previousProjection))
    ) {
      previousProjection.copy(viewProjection);
      previousBuilding = building;
      const anchors = building
        ? campusStations
            .filter((station) => station.building === building)
            .map(({ id }) => [id, stationAnchors.get(id)] as const)
        : keys.map(
            (key) =>
              [key, new Vector3(...campusBuildings[key].position)] as const,
          );
      const labels: CampusLabels = {};
      for (const [id, anchor] of anchors) {
        if (!anchor) continue;
        const point = anchor.clone().project(camera);
        labels[id] = { x: (point.x + 1) * 50, y: (1 - point.y) * 50 };
      }
      onLabels(labels);
    }
    if (tourFrame && tourFrame.stage !== "hub" && !document.hidden) {
      if (motionAllowed) redraw();
      else animationTimer = window.setTimeout(redraw, 125);
    } else if (animateTraffic || animateHub) {
      animationTimer = window.setTimeout(redraw, 32);
    }
  }

  // Quantity tags overlay the canvas but belong to the same zoom surface.
  const viewport = host.parentElement;
  function zoomThroughTag(event: WheelEvent) {
    if (!controls.enabled || event.target === renderer.domElement) return;
    event.preventDefault();
    renderer.domElement.dispatchEvent(
      new WheelEvent("wheel", {
        clientX: event.clientX,
        clientY: event.clientY,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaMode: event.deltaMode,
        ctrlKey: event.ctrlKey,
        cancelable: true,
        bubbles: false,
      }),
    );
  }

  controls.addEventListener("change", redraw);
  viewport?.addEventListener("wheel", zoomThroughTag, { passive: false });
  reducedMotion.addEventListener("change", redraw);
  document.addEventListener("visibilitychange", redraw);
  return {
    redraw,
    pauseTraffic(paused: boolean) {
      trafficPaused = paused;
      redraw();
    },
    update(
      next: Building,
      visible: readonly CampusTrafficGroup[],
      activeGroup: string | null,
      selectedStation: string | null,
      showcase: CampusRoute | null,
      taskSelected: boolean,
      hubOperations: HubEquipmentOperations,
      live: boolean,
    ) {
      if (!model || closed) return;
      const showcaseRouteId = showcase?.join("-");
      const vehicleIds = new Set(
        visible.filter(({ route }) => !live || !route).map(({ id }) => id),
      );
      if (showcaseRouteId && !next) vehicleIds.add(showcaseRouteId);
      movingVehicles = !live && visible.some(({ route }) => route);
      const visibleIds = new Set(visible.map(({ id }) => id));
      for (const { id, route } of visible) if (route) addRoute(id, route);
      const rendered: string[] = [];
      for (const [id, layer] of routeLayers) {
        layer.group.visible =
          (showcase && !next && id === showcaseRouteId) || visibleIds.has(id);
        if (layer.group.visible && !next) rendered.push(id);
        layer.material.opacity =
          activeGroup === id || taskSelected ? 0.94 : showcase ? 0.6 : 0.53;
      }
      renderer.domElement.dataset.renderedRoutes = rendered.join(" ");
      traffic?.update(vehicleIds, activeGroup);
      const operationState = Object.entries(hubOperations)
        .map(([id, operation]) => id + ":" + operation?.state)
        .join("|");
      if (operationState !== hubState) {
        if (hub) {
          hub.resetMaterials();
          scene.remove(hub.root);
          release(hub.root);
        }
        hub = createHubEquipment(model, hubOperations);
        scene.add(hub.root);
        hubState = operationState;
      }
      hub?.select(next === "hub" ? selectedStation : null);
      if (tour && tour.id !== showcaseRouteId) {
        tour = null;
        if (!building && !next) finish(overview);
      }
      if (!configured) {
        building = next;
        finish(next ? preset(next) : overview);
        configured = true;
      } else if (building !== next) {
        const from = snapshot();
        if (!building && next && !transition && !tour) overview = from;
        building = next;
        const to = next ? preset(next) : overview;
        if (reducedMotion.matches) finish(to);
        else {
          controls.enabled = false;
          routes.visible = false;
          if (traffic) traffic.root.visible = false;
          transition = {
            start: performance.now(),
            from,
            to,
            alphas: layers.map((layer) => layer.alpha),
          };
          onMotion(true);
        }
      }
      if (showcaseRouteId && !tour && !next && paths.has(showcaseRouteId)) {
        if (!transition) overview = snapshot();
        tour = {
          id: showcaseRouteId,
          start: performance.now(),
          stage: "entry",
        };
        finish(overview);
      }
      redraw();
    },
    pick(x: number, y: number) {
      if (!model || transition || (tour && !building)) return;
      const box = renderer.domElement.getBoundingClientRect();
      const ray = new Raycaster();
      ray.setFromCamera(
        new Vector2(
          (2 * (x - box.left)) / box.width - 1,
          1 - (2 * (y - box.top)) / box.height,
        ),
        camera,
      );
      if (building) {
        const room = model.getObjectByName(building + "-inside");
        const hit = room && ray.intersectObject(room, true)[0];
        for (
          let object: Object3D | null | undefined = hit?.object;
          object && object !== room;
          object = object.parent
        ) {
          if (object.name.startsWith("station-"))
            return { station: object.name.slice("station-".length) };
        }
        if (hit) return;
        const exterior = model.children.filter(
          (root) => root.visible && root.name.startsWith(building + "-"),
        );
        if (!ray.intersectObjects(exterior, true).length)
          return { outside: true };
        return;
      }
      const site = ray.intersectObjects(
        model.children.filter((root) => root.visible),
        true,
      )[0];
      const cart = traffic?.pick(ray);
      if (cart && (!site || cart.distance < site.distance))
        return { cart: cart.id };
      let object = site?.object;
      while (object?.parent && object.parent !== model) object = object.parent;
      const pickedBuilding = keys.find(
        (key) =>
          object?.name === key + "-cover" ||
          object?.name === key + "-shell" ||
          object?.name === key + "-walls" ||
          object?.name === key + "-window-frame" ||
          object?.name === key + "-inside",
      );
      if (pickedBuilding) return { building: pickedBuilding };
    },
    async load() {
      const signal = loadController.signal;
      const [campus, cart, materials] = await Promise.allSettled([
        loadModel(campusUrl, signal),
        loadModel(cartUrl, signal),
        loadCampusSurfaces(),
      ]);
      if (
        closed ||
        campus.status === "rejected" ||
        cart.status === "rejected"
      ) {
        if (campus.status === "fulfilled") release(campus.value);
        if (cart.status === "fulfilled") release(cart.value);
        if (materials.status === "fulfilled") materials.value.dispose();
        if (!closed) throw new Error("园区模型无法读取");
        return;
      }
      model = campus.value;
      for (const [lobby, x, y, z, width] of [
        ["hub", 0, 2.82, 2.7, 2.65],
        ["intake", -25.8, 2.06, 3.03, 2.05],
      ] as const) {
        const cover = model.getObjectByName(lobby + "-cover");
        if (!cover) continue;
        const strip = new Mesh(
          new BoxGeometry(width, 0.035, 0.07),
          new MeshBasicMaterial({ color: "#ffd5a0", toneMapped: false }),
        );
        strip.position.set(x, y, z);
        cover.add(strip);
      }
      layers = layersFor(model);
      if (materials.status === "fulfilled") {
        surfaces = materials.value;
        scene.background = surfaces.outdoorSky;
        scene.environment = surfaces.reflections;
        scene.environmentRotation.y = -0.6;
        scene.fog = campusHaze;
        scene.environmentIntensity = 0.22;
        scene.backgroundIntensity = 1.08;
        scene.backgroundBlurriness = 0;
        scene.backgroundRotation.y = -0.6;
        model.getObjectByName("site")?.children.forEach((part) => {
          if (/树冠|沙盘边缘|园区草坪/.test(part.name)) part.visible = false;
        });
        const landscape = createCampusLandscape(
          surfaces.grass,
          surfaces.outdoorGrass,
          surfaces.asphalt,
          surfaces.leaves,
          surfaces.detailedCanopy,
        );
        const landscapeLayers = layersFor(landscape);
        layers.push(...landscapeLayers);
        surfaces.apply(landscape, "campus");
        scene.add(landscape);
        surfaces.apply(model, "campus");
        surfaces.apply(cart.value, "cart");
      }
      for (const layer of layers) {
        if (!layer.root.name.endsWith("-walls")) continue;
        for (const binding of layer.materials) {
          if (binding.display instanceof MeshStandardMaterial)
            binding.wallColor = binding.display.color.clone();
        }
      }
      for (const { id } of campusStations) {
        const node = model.getObjectByName("station-" + id);
        if (!node) continue;
        const bounds = new Box3().setFromObject(node);
        const center = bounds.getCenter(new Vector3());
        center.y = bounds.max.y + 0.24;
        stationAnchors.set(id, center);
      }
      traffic = createCampusVehicles(cart.value, campusTrafficLayout, paths);
      scene.add(model, traffic.root);
      daylight = createCampusDaylight(
        renderer,
        scene,
        sun,
        model,
        traffic.root,
      );
    },
    close() {
      if (closed) return;
      closed = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(animationTimer);
      window.clearTimeout(hubWarmup);
      viewport?.removeEventListener("wheel", zoomThroughTag);
      reducedMotion.removeEventListener("change", redraw);
      document.removeEventListener("visibilitychange", redraw);
      loadController.abort();
      controls.dispose();
      daylight?.close();
      release(scene);
      surfaces?.dispose();
      for (const layer of layers)
        for (const { original } of layer.materials) original.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
