import { expect, test } from "bun:test";
import { mock } from "node:test";
import { deleteRoom, room, type Controller, type Socket } from "./hub.m";
import { proposeTask, submitProof, TASK_VOTE_WINDOW_MS, taskViews } from "./hub-task.m";
import { attachLink } from "./link.m";

test.each([false, true])("an unvoted task review fails at the deadline (single: %s)", single => {
  mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const roomState = room("unvoted-task-review");
  try {
    const frames: unknown[] = [];
    const socket: Socket = { send: data => frames.push(JSON.parse(data)), close: () => {} };
    const image = { type: "image/png", bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) };
    const link = attachLink(roomState, socket, single);
    link.ready = true;
    link.profileSet = true;
    link.cover = { ...image, version: 1 };
    const controller: Controller = {
      socket: { send: () => {}, close: () => {} },
      id: "master",
      agent: "test",
      ready: true,
      connectedAt: Date.now(),
      subscriptions: new Set(),
      lastSeen: Date.now(),
    };
    roomState.controllers.add(controller);

    const punishSeconds = 7;
    proposeTask(roomState, controller, link.bridgeId!, "Water the plants", null, punishSeconds);
    const [task] = taskViews(roomState);
    expect(task?.status).toBe("assigned");
    expect(submitProof(roomState, link, task!.id, image)).toBe("submitted");

    mock.timers.tick(TASK_VOTE_WINDOW_MS - 1);
    expect(taskViews(roomState)[0]).toMatchObject({ status: "review", review: { approve: 0, reject: 0 } });
    expect(link.punishment?.until()).toBe(0);

    mock.timers.tick(1);
    expect(taskViews(roomState)[0]).toMatchObject({ status: "failed", review: { approve: 0, reject: 0 } });
    expect(frames).toContainEqual({ type: "punish", until: Date.now() + punishSeconds * 1000, devices: [] });
  } finally {
    deleteRoom(roomState.channelId);
    mock.timers.reset();
  }
});
