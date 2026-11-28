/// <reference lib="deno.ns" />
import { assertEquals } from "@std/assert";
import { parentRecordFromChildUpdate } from "./breakaway-record.mjs";

const carrier = {
  id: "carrier",
  name: "Carrier",
  hullOptions: [{ kind: "breakaway" }],
  breakawayHulls: ["wing"]
};
const wing = { id: "wing", name: "Wing", hullOptions: [{ kind: "breakaway" }] };
const pod = { id: "pod", name: "Pod", hullOptions: [{ kind: "breakaway" }] };

Deno.test("parentRecordFromChildUpdate copies a renamed child onto the parent catalog", () => {
  const record = {
    currentId: carrier.id,
    designs: [carrier],
    modules: [wing]
  };
  const next = parentRecordFromChildUpdate(
    record,
    { oldId: wing.id, slotIndex: 0, kind: "breakaway" },
    { ...wing, name: "Port Wing" },
    []
  );
  assertEquals(next?.designs[0].breakawayHulls, ["wing"]);
  assertEquals(next?.modules, [{ ...wing, name: "Port Wing" }]);
  assertEquals(record.modules[0].name, "Wing");
});

Deno.test("parentRecordFromChildUpdate retargets the parent hull at a new child design id", () => {
  const record = {
    currentId: carrier.id,
    designs: [carrier],
    modules: [wing]
  };
  const next = parentRecordFromChildUpdate(
    record,
    { oldId: wing.id, slotIndex: 0, kind: "breakaway" },
    { id: "wing-2", name: "Port Wing", hullOptions: [{ kind: "breakaway" }] },
    []
  );
  assertEquals(next?.designs[0].breakawayHulls, ["wing-2"]);
  assertEquals(next?.modules, [{
    id: "wing-2",
    name: "Port Wing",
    hullOptions: [{ kind: "breakaway" }]
  }]);
});

Deno.test("parentRecordFromChildUpdate retargets a nested hull on its breakaway parent", () => {
  const record = {
    currentId: wing.id,
    designs: [{ ...wing, breakawayHulls: ["pod"] }],
    modules: [pod]
  };
  const next = parentRecordFromChildUpdate(
    record,
    { oldId: pod.id, slotIndex: 0, kind: "breakaway" },
    { id: "pod-b", name: "Cargo pod", hullOptions: [{ kind: "breakaway" }] },
    []
  );
  assertEquals(next?.designs[0].breakawayHulls, ["pod-b"]);
  assertEquals(next?.modules, [{
    id: "pod-b",
    name: "Cargo pod",
    hullOptions: [{ kind: "breakaway" }]
  }]);
});

Deno.test("parentRecordFromChildUpdate copies a nested child onto the grandparent catalog", () => {
  const joined = { ...wing, breakawayHulls: ["pod"] };
  const record = {
    currentId: carrier.id,
    designs: [{ ...carrier }],
    modules: [joined, pod]
  };
  const next = parentRecordFromChildUpdate(
    record,
    { oldId: wing.id, slotIndex: 0, kind: "breakaway" },
    { ...joined, breakawayHulls: ["pod-b"] },
    [{ id: "pod-b", name: "Cargo pod", hullOptions: [{ kind: "breakaway" }] }]
  );
  assertEquals(next?.designs[0].breakawayHulls, ["wing"]);
  assertEquals(next?.modules.find((row) => row.id === "wing")?.breakawayHulls, ["pod-b"]);
  assertEquals(next?.modules.find((row) => row.id === "pod-b")?.name, "Cargo pod");
  assertEquals(next?.modules.some((row) => row.id === "pod"), false);
});
