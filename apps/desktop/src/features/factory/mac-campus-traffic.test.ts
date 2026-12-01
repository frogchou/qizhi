import { describe, expect, it } from "vitest";
import { campusDemoTasks } from "./mac-campus-demo";
import {
  campusBuildings,
  projectCampusTask,
  type CampusBuilding,
} from "./mac-campus-model";
import { campusLane, campusTraffic, rightLanePath } from "./mac-campus-traffic";
import { campusVehicleProgress } from "./mac-campus-vehicles";

const [waiting, delivered] = campusDemoTasks;
function trafficRecord(detail: (typeof campusDemoTasks)[number]) {
  return {
    id: detail.task.id,
    goal: detail.task.goal,
    view: projectCampusTask(detail),
  };
}

describe("macOS 园区交接交通", () => {
  it("任意两座建筑之间的右车道都沿可用的园区道路连通", () => {
    const buildings = Object.keys(campusBuildings) as CampusBuilding[];
    for (const from of buildings) {
      for (const to of buildings) {
        if (from === to) continue;
        const lane = campusLane([from, to]);
        expect(lane.getLength()).toBeGreaterThan(2);
        expect(lane.getPoint(0.5).toArray().every(Number.isFinite)).toBe(true);
      }
    }
  });

  it("运行时到验收的路线连接两栋楼的门口", () => {
    const lane = campusLane(["runtime", "output"]);
    const start = lane.getPoint(0);
    const end = lane.getPoint(1);
    expect(start.x).toBeCloseTo(11, 0);
    expect(start.z).toBeCloseTo(16.929, 0);
    expect(end.x).toBeCloseTo(27, 0);
    expect(end.z).toBeCloseTo(11.034, 0);
  });

  it("两个方向各自沿右车道，调头换到对侧", () => {
    const center = [
      [0, 0, 9],
      [24, 0, 9],
    ];
    const east = rightLanePath(center);
    const west = rightLanePath([...center].reverse());
    expect(east.getPoint(0.5).z).toBeGreaterThan(9);
    expect(west.getPoint(0.5).z).toBeLessThan(9);
    expect(east.getTangent(0.5).x).toBeCloseTo(1);
    expect(west.getTangent(0.5).x).toBeCloseTo(-1);
  });

  it("小车从接待门口沿道路开到中台南门，再回起点继续同向行驶", () => {
    const lane = campusLane(["intake", "hub"]);
    const length = lane.getLength();
    const start = lane.getPoint(campusVehicleProgress(0, length));
    const approach = lane.getPoint(campusVehicleProgress(5, length));
    const arrival = lane.getPoint(
      campusVehicleProgress((length - 2.5) / 3.4, length),
    );
    const restarted = lane.getPoint(
      campusVehicleProgress((length - 2.5) / 3.4 + 0.7, length),
    );
    expect(start.x).toBeLessThan(-26);
    expect(start.z).toBeCloseTo(4.659 + 1.25);
    expect(approach.z).toBeCloseTo(9.45);
    expect(approach.x).toBeGreaterThan(start.x);
    expect(arrival.x).toBeCloseTo(0.45);
    expect(arrival.z).toBeCloseTo(4.081 + 1.25, 1);
    expect(restarted.distanceTo(start)).toBeLessThan(0.01);
  });

  it("结束的工单从组车扣除，最后一单结束才撤掉整组", () => {
    const other = {
      ...waiting,
      task: { ...waiting.task, id: "other-waiting" },
    };
    const after = {
      ...waiting,
      task: { ...waiting.task, state: "accepted" },
    };
    const groups = (records: (typeof campusDemoTasks)[number][]) =>
      campusTraffic(records.map(trafficRecord));
    expect(
      groups([waiting, other, delivered]).map((g) => g.members.length),
    ).toEqual([2, 2]);
    expect(
      groups([after, other, delivered]).map((g) => g.members.length),
    ).toEqual([1, 1]);
    expect(groups([after, delivered])).toEqual([]);
    expect(projectCampusTask(delivered).outputs).toHaveLength(1);
  });
});
