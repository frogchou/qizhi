import { MathUtils, Spherical, Vector3, type CurvePath } from "three";

export type ShowcaseStage = "entry" | "cart" | "hub";

export function showcaseShot(
  elapsed: number,
  lane: CurvePath<Vector3>,
  reducedMotion: boolean,
  entrance: boolean,
) {
  const length = lane.getLength();
  const entryTime = entrance ? 1400 : 0;
  const driveTime = ((length - 2.5) / 3.4) * 1000;
  const endTime = reducedMotion ? 350 : entryTime + driveTime + 450;
  const stage: ShowcaseStage =
    elapsed >= endTime ? "hub" : elapsed >= entryTime ? "cart" : "entry";
  const drive = reducedMotion
    ? stage === "entry"
      ? 0
      : stage === "hub"
        ? 1
        : 0.5
    : MathUtils.clamp((elapsed - entryTime) / driveTime, 0, 1);
  const progress = (1.25 + (length - 2.5) * drive) / length;
  const vehicle = lane.getPoint(progress);
  const arrival = MathUtils.smoothstep(drive, 0.84, 1);
  const approach = new Vector3(vehicle.x + 4.25, 1.45, vehicle.z - 0.65).lerp(
    entrance
      ? new Vector3(0, 1.95, 2.65)
      : lane.getPoint(1).add(new Vector3(0, 1.8, 0)),
    arrival,
  );
  const blend = !entrance
    ? 1
    : reducedMotion
      ? Number(stage !== "entry")
      : MathUtils.smoothstep(elapsed, entryTime, entryTime + 1050);
  return {
    stage,
    progress,
    pose: {
      target: new Vector3(-32.1, 7.15, 20.4).lerp(approach, blend),
      orbit: new Spherical(
        MathUtils.lerp(25, 11.8 + 8.5 * arrival, blend),
        MathUtils.lerp(1.54, 1.46 - 0.21 * arrival, blend),
        MathUtils.lerp(0.25, -1.06 + 1.43 * arrival, blend),
      ),
      width: MathUtils.lerp(32, 14.6 + 5.6 * arrival, blend),
    },
  };
}
