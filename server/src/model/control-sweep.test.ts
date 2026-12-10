import { expect, test } from "bun:test";
import { CONTROLLER_DEAD_MS, controllerPong, masterIdFor, openController, sweepControllers } from "./control.m";
import { deleteRoom, getRoom, type Socket } from "./hub.m";

const fakeSocket = () => {
  const calls = { ping: 0, terminate: 0, close: 0 };
  const socket: Socket = {
    send: () => {},
    close: () => { calls.close++; },
    ping: () => { calls.ping++; },
    terminate: () => { calls.terminate++; },
  };
  return { socket, calls };
};

test("the sweep pings live masters and drops silent ones at once", () => {
  const channelId = "sweep-test";
  try {
    const live = fakeSocket();
    const dead = fakeSocket();
    openController(channelId, live.socket);
    openController(channelId, dead.socket);
    const roomState = getRoom(channelId)!;
    const [liveController, deadController] = [...roomState.controllers];
    const now = Date.now() + CONTROLLER_DEAD_MS + 1000;
    liveController!.lastSeen = now - 1000;
    deadController!.lastSeen = now - CONTROLLER_DEAD_MS;

    expect(sweepControllers(now)).toBe(1);
    expect(live.calls).toEqual({ ping: 1, terminate: 0, close: 0 });
    expect(dead.calls.terminate).toBe(1);
    expect([...roomState.controllers]).toEqual([liveController!]);
  } finally {
    clearTimeout([...(getRoom(channelId)?.controllers ?? [])][0]?.timer);
    deleteRoom(channelId);
  }
});

test("a WebSocket pong keeps a quiet master", () => {
  const channelId = "sweep-pong-test";
  try {
    const quiet = fakeSocket();
    openController(channelId, quiet.socket);
    const controller = [...getRoom(channelId)!.controllers][0]!;
    controller.lastSeen = 0;
    controllerPong(channelId, quiet.socket);
    expect(sweepControllers()).toBe(0);
    expect(quiet.calls.ping).toBe(1);
  } finally {
    clearTimeout([...(getRoom(channelId)?.controllers ?? [])][0]?.timer);
    deleteRoom(channelId);
  }
});

test("master ids are stable per channel and session, and differ across channels", () => {
  const session = "s".repeat(32);
  expect(masterIdFor("a", session)).toBe(masterIdFor("a", session));
  expect(masterIdFor("a", session)).not.toBe(masterIdFor("b", session));
  expect(masterIdFor("a", session)).toMatch(/^[0-9a-f]{32}$/);
});
