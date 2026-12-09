import {
  Box3,
  Color,
  EquirectangularReflectionMapping,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  type MeshStandardMaterialParameters,
  type Group,
} from "three";

import type { CampusBuilding } from "./mac-campus-model";

import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import reflectionHdr from "./campus-assets/surfaces/daylight-environment.hdr?url&no-inline";
import outdoorSky from "./campus-assets/surfaces/outdoor-sky.jpg?url&no-inline";
import canopy from "./campus-assets/surfaces/broadleaf-canopy.webp?url&no-inline";
import leaves from "./campus-assets/surfaces/leaves.png?url&no-inline";
import outdoorGrass from "./campus-assets/surfaces/outdoor-grass.jpg?url&no-inline";
import grass from "./campus-assets/surfaces/grass.png?url&no-inline";
import metal from "./campus-assets/surfaces/metal.png?url&no-inline";
import paint from "./campus-assets/surfaces/paint.png?url&no-inline";
import rubber from "./campus-assets/surfaces/rubber.png?url&no-inline";
import asphaltColor from "./campus-assets/surfaces/asphalt-color.webp?url&no-inline";
import asphaltNormal from "./campus-assets/surfaces/asphalt-normal.webp?url&no-inline";
import asphaltRough from "./campus-assets/surfaces/asphalt-rough.webp?url&no-inline";
import facadeColor from "./campus-assets/surfaces/facade-color.webp?url&no-inline";
import facadeNormal from "./campus-assets/surfaces/facade-normal.webp?url&no-inline";
import facadeRough from "./campus-assets/surfaces/facade-rough.webp?url&no-inline";
import concreteColor from "./campus-assets/surfaces/concrete-color.webp?url&no-inline";
import concreteNormal from "./campus-assets/surfaces/concrete-normal.webp?url&no-inline";
import concreteRough from "./campus-assets/surfaces/concrete-rough.webp?url&no-inline";
import oakColor from "./campus-assets/surfaces/oak-color.webp?url&no-inline";
import oakNormal from "./campus-assets/surfaces/oak-normal.webp?url&no-inline";
import oakRough from "./campus-assets/surfaces/oak-rough.webp?url&no-inline";
import roofColor from "./campus-assets/surfaces/roof-color.webp?url&no-inline";
import roofNormal from "./campus-assets/surfaces/roof-normal.webp?url&no-inline";
import roofRough from "./campus-assets/surfaces/roof-rough.webp?url&no-inline";

const styles = { grass, metal, paint, rubber };
const materialImages = {
  asphalt: [asphaltColor, asphaltNormal, asphaltRough],
  facade: [facadeColor, facadeNormal, facadeRough],
  stone: [concreteColor, concreteNormal, concreteRough],
  oak: [oakColor, oakNormal, oakRough],
  roof: [roofColor, roofNormal, roofRough],
} as const;
type PhotographicSurface = keyof typeof materialImages;
type Surface = keyof typeof styles | PhotographicSurface;

const materialSettings: Record<
  PhotographicSurface,
  MeshStandardMaterialParameters
> = {
  asphalt: {
    color: "#eceee8",
    roughness: 1,
    metalness: 0,
    normalScale: new Vector2(0.68, 0.68),
  },
  facade: {
    // Retain the photographed tile detail with the park's pale concrete finish.
    color: new Color().setRGB(8.0, 7.4, 6.8),
    roughness: 0.96,
    metalness: 0,
    normalScale: new Vector2(0.52, 0.52),
  },
  stone: {
    // Match light aggregate concrete and avoid tinting the sun patch brown.
    color: new Color().setRGB(2.4, 2.45, 2.9),
    roughness: 0.97,
    metalness: 0,
    normalScale: new Vector2(0.28, 0.28),
  },
  oak: {
    color: "#e8d9c2",
    roughness: 0.82,
    metalness: 0,
    normalScale: new Vector2(0.23, 0.23),
  },
  roof: {
    color: "#9fa9b4",
    roughness: 0.74,
    metalness: 0.62,
    envMapIntensity: 1.4,
    normalScale: new Vector2(0.4, 0.4),
  },
};

// Public rooms use warm concrete and fine joinery. The working rooms
// distinguish powder-coated machinery, storage and raised service flooring.
const workshopFinishes: Partial<
  Record<
    CampusBuilding,
    { floor: [number, number, number]; tile: [number, number]; enamel: string }
  >
> = {
  intake: { floor: [1, 0.96, 0.85], tile: [1.2, 0.6], enamel: "#c4b9a2" },
  agents: { floor: [0.74, 0.84, 0.93], tile: [1.8, 1.2], enamel: "#a0b4b8" },
  assets: { floor: [0.83, 0.87, 0.79], tile: [1.2, 0.6], enamel: "#a6b6a1" },
  runtime: { floor: [0.55, 0.72, 0.9], tile: [0.6, 0.6], enamel: "#687e8c" },
  output: { floor: [0.96, 0.9, 0.8], tile: [1.8, 1.2], enamel: "#b8c0b0" },
};

export async function loadCampusSurfaces() {
  const loader = new TextureLoader();
  const entries = Object.entries({
    ...styles,
    outdoorSky,
    outdoorGrass,
    leaves,
    canopy,
  });
  const [images, photographed, environment] = await Promise.all([
    Promise.all(
      entries.map(
        async ([name, url]) => [name, await loader.loadAsync(url)] as const,
      ),
    ),
    Promise.all(
      (Object.keys(materialImages) as PhotographicSurface[]).map(
        async (name) => {
          const maps = await Promise.all(
            materialImages[name].map((url) => loader.loadAsync(url)),
          );
          for (const map of maps) {
            map.wrapS = map.wrapT = RepeatWrapping;
            map.anisotropy = 4;
            map.flipY = false;
            if (name === "asphalt") map.repeat.set(1.45, 1.45);
          }
          const [map, normalMap, roughnessMap] = maps;
          map.colorSpace = SRGBColorSpace;
          return [
            name,
            { ...materialSettings[name], map, normalMap, roughnessMap },
          ] as const;
        },
      ),
    ),
    new HDRLoader().loadAsync(reflectionHdr),
  ]);
  const textures = new Map(images);
  const finishes = new Map(photographed);
  for (const name of Object.keys(styles)) {
    const texture = textures.get(name)!;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = 4;
    texture.flipY = false;
    texture.colorSpace = SRGBColorSpace;
  }
  environment.mapping = EquirectangularReflectionMapping;

  const background = textures.get("outdoorSky")!;
  background.colorSpace = SRGBColorSpace;
  background.mapping = EquirectangularReflectionMapping;
  textures.get("leaves")!.colorSpace = SRGBColorSpace;
  textures.get("canopy")!.colorSpace = SRGBColorSpace;
  const field = textures.get("outdoorGrass")!;
  field.colorSpace = SRGBColorSpace;
  field.wrapS = field.wrapT = RepeatWrapping;
  field.anisotropy = 4;

  return {
    reflections: environment,
    outdoorSky: background,
    asphalt: finishes.get("asphalt")!,
    grass: textures.get("grass")!,
    outdoorGrass: field,
    leaves: textures.get("leaves")!,
    detailedCanopy: textures.get("canopy")!,
    apply(model: Group, modelKind: "campus" | "cart") {
      const updated = new Set<MeshStandardMaterial>();
      const apply = (
        material: MeshStandardMaterial,
        layer: string,
        mesh: Mesh,
      ) => {
        if (updated.has(material)) return;
        updated.add(material);
        const family = material.userData.campusSurface as Surface | undefined;
        if (family) {
          const finish = finishes.get(family as PhotographicSurface);
          if (finish) material.setValues(finish);
          else material.map = textures.get(family) ?? null;
        }
        if (family === "grass") {
          material.map = field;
          material.color.set("#d9dfbd");
        }
        if (family === "asphalt") {
          // The authored roughness map preserves aggregate variation; lift its
          // midtones so wet-looking highlights do not flatten the close road.
          material.customProgramCacheKey = () => "campus-asphalt";
          material.onBeforeCompile = (shader) => {
            shader.fragmentShader = shader.fragmentShader.replace(
              "#include <roughnessmap_fragment>",
              `#include <roughnessmap_fragment>
               roughnessFactor = mix(0.78, 1.0, roughnessFactor);`,
            );
          };
        }
        if (layer === "output-cover" && material.name.startsWith("验收屋面"))
          material.color.multiplyScalar(0.73);
        if (family === "metal") {
          material.metalness = 0.5;
          material.roughness = 0.3;
          material.envMapIntensity = 1.65;
        }
        const building = layer.split("-")[0] as CampusBuilding;
        const workshop =
          modelKind === "campus" ? workshopFinishes[building] : undefined;
        if (workshop) {
          const inside = layer.endsWith("-inside");
          if (family === "metal") {
            const frame = material.name.startsWith("frame_graphite");
            material.color.multiplyScalar(frame ? 0.68 : 0.9);
            material.roughness = frame ? 0.49 : 0.34;
            material.metalness = frame ? 0.32 : 0.58;
            material.envMapIntensity = frame ? 1.05 : 1.5;
          }
          if (inside && material.name.startsWith("暖白涂装")) {
            material.color.set(workshop.enamel);
            material.roughness = 0.65;
            material.metalness = 0.08;
          }
          if (inside && material.name.startsWith("熄屏")) {
            material.color.set("#182a33");
            material.roughness = 0.26;
            material.metalness = 0.14;
          }
          if (inside && material.name.startsWith("track_idle")) {
            material.roughness = 0.82;
            material.metalness = 0;
          }
        }
        if (modelKind === "cart") {
          if (material.name.startsWith("车头 ·")) {
            material.color.set("#c8cfc7");
            material.roughness = 0.33;
            material.envMapIntensity = 1.25;
          } else if (material.name.startsWith("货箱 ·")) {
            material.color.set("#4f7475");
            material.metalness = 0.12;
            material.roughness = 0.52;
            material.envMapIntensity = 0.9;
            material.customProgramCacheKey = () => "campus-cargo-panels";
            material.onBeforeCompile = (shader) => {
              shader.fragmentShader = shader.fragmentShader.replace(
                "#include <map_fragment>",
                `#include <map_fragment>
                 vec2 panelUv = vMapUv * vec2(3.0, 2.0);
                 vec2 panelEdge = min(fract(panelUv), 1.0 - fract(panelUv));
                 float panelSeam = 1.0 - smoothstep(0.012, 0.034, min(panelEdge.x, panelEdge.y));
                 diffuseColor.rgb *= 1.0 - panelSeam * 0.16;`,
              );
            };
          } else if (material.name.startsWith("货斗 ·")) {
            material.color.set("#9aaeb1");
            material.metalness = 0.58;
            material.roughness = 0.28;
            material.envMapIntensity = 1.9;
          }
        }
        if (
          mesh.parent?.name === "station-dispatch" &&
          material.name.startsWith("screen_idle")
        ) {
          material.color.set("#314d50");
          material.roughness = 0.36;
          material.metalness = 0.22;
        }
        if (/实体牌面深青绿/.test(material.name)) {
          material.color.set("#203c53");
          material.roughness = 0.58;
        }
        if (/glass_|天窗/.test(material.name)) {
          material.color.set(
            /天窗|skylight/.test(material.name) ? "#5f879b" : "#3b5d70",
          );
          if (
            /^glass_/.test(material.name) &&
            (layer === "hub-cover" || layer === "intake-cover")
          )
            material.color.set("#738a89");
          if (
            workshop &&
            layer.endsWith("-cover") &&
            building !== "intake" &&
            /^glass_/.test(material.name)
          )
            material.color.set("#547479");
          material.roughness = 0.12;
          material.metalness = 0.06;
          material.envMapIntensity = 1.2;
          material.customProgramCacheKey = () => "campus-pane";
          material.onBeforeCompile = (shader) => {
            shader.uniforms.campusSky = { value: background };
            shader.fragmentShader =
              "uniform sampler2D campusSky;\n" +
              shader.fragmentShader.replace(
                "#include <opaque_fragment>",
                `
                vec3 toEye = normalize(vViewPosition);
                float spread = 1.0 - abs(dot(normal, toEye));
                float fresnel = 0.05 + 0.3 * spread * spread;
                vec3 skyDirection = inverseTransformDirection(reflect(-toEye, normal), viewMatrix);
                // Use the same panorama and heading as the sky above the campus.
                skyDirection.xz = mat2(0.8253356, -0.5646425, 0.5646425, 0.8253356) * skyDirection.xz;
                vec3 reflectedSky = texture2D(campusSky, equirectUv(skyDirection)).rgb;
                outgoingLight = mix(outgoingLight, reflectedSky * 1.05, fresnel);
                #include <opaque_fragment>
                `,
              );
          };
        }
        if (
          layer.startsWith("agents-") &&
          /panel_silver|concrete_warm/.test(material.name)
        ) {
          material.color.multiplyScalar(0.81);
        }
        const floor =
          layer.endsWith("-shell") &&
          /浅灰地坪|floor_concrete|floor_steel/.test(material.name);
        if (!floor) return;
        const hubFloor = layer === "hub-shell";
        material.setValues(finishes.get("stone")!);
        if (hubFloor) material.color.multiplyScalar(0.9);
        if (workshop)
          material.color.multiply(new Color().setRGB(...workshop.floor));
        material.roughness = hubFloor ? 0.95 : 0.91;
        material.metalness = layer === "runtime-shell" ? 0.1 : 0.01;
        material.normalScale.setScalar(hubFloor ? 0.2 : 0.25);
        const bounds = new Box3().setFromObject(mesh);
        const repeats = workshop
          ? new Vector2(1 / workshop.tile[0], 1 / workshop.tile[1])
          : new Vector2(1.4, 1.4);
        material.customProgramCacheKey = () => "campus-workshop-seams";
        material.onBeforeCompile = (shader) => {
          shader.uniforms.campusFloorOrigin = { value: bounds.min };
          shader.uniforms.campusFloorRepeats = { value: repeats };
          shader.uniforms.campusFloorSeam = { value: hubFloor ? 0.13 : 0.23 };
          shader.vertexShader =
            "varying vec2 vCampusFloor;\n" +
            shader.vertexShader.replace(
              "#include <project_vertex>",
              "#include <project_vertex>\nvCampusFloor = (modelMatrix * vec4(transformed, 1.0)).xz;",
            );
          shader.fragmentShader =
            "varying vec2 vCampusFloor;\nuniform vec3 campusFloorOrigin;\nuniform vec2 campusFloorRepeats;\nuniform float campusFloorSeam;\n" +
            shader.fragmentShader.replace(
              "#include <map_fragment>",
              `
              #include <map_fragment>
              vec2 pavers = (vCampusFloor - campusFloorOrigin.xz) * campusFloorRepeats;
              vec2 joint = abs(fract(pavers - 0.5) - 0.5);
              vec2 pixelSize = max(fwidth(pavers), vec2(0.012));
              vec2 seams = (1.0 - smoothstep(vec2(0.007), vec2(0.007) + pixelSize, joint))
                * (1.0 - smoothstep(vec2(0.045), vec2(0.22), pixelSize));
              diffuseColor.rgb *= 1.0 - max(seams.x, seams.y) * campusFloorSeam;
              `,
            );
        };
      };
      for (const layer of model.children) {
        layer.traverse((object) => {
          if (!(object instanceof Mesh)) return;
          const materials = Array.isArray(object.material)
            ? object.material
            : [object.material];
          for (const material of materials)
            if (material instanceof MeshStandardMaterial)
              apply(material, layer.name, object);
        });
      }
    },
    dispose() {
      for (const texture of textures.values()) texture.dispose();
      for (const { map, normalMap, roughnessMap } of finishes.values()) {
        map.dispose();
        normalMap.dispose();
        roughnessMap.dispose();
      }
      environment.dispose();
    },
  };
}
