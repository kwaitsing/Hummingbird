import { Elysia } from "urn-development-pack";
import { channels } from "@model/channel.m";
import { closeDevice, deviceMessage, openDevice } from "@model/endpoint.m";
import { closeController, CONTROLLER_PING_MS, controllerMessage, controllerPong, openController, sweepControllers } from "@model/control.m";

// Maps each open socket to the channel it authenticated against.
const socketChannelIds = new WeakMap<object, string>();

// Pings masters and drops dead ones (see sweepControllers). unref: it must not keep a test process alive.
setInterval(() => sweepControllers(), CONTROLLER_PING_MS).unref?.();

export const websockets = new Elysia()
  .ws("/device/:key", {
    beforeHandle({ params, set }) {
      if (!channels.byDeviceKey(params.key)) {
        set.status = 401;
        return "Unauthorized";
      }
    },
    open(ws) {
      const channel = channels.byDeviceKey(ws.data.params.key);
      if (!channel) {
        ws.close(4002);
        return;
      }
      socketChannelIds.set(ws.raw, channel.id);
      openDevice(channel, ws.raw);
    },
    message(ws, data) {
      const channelId = socketChannelIds.get(ws.raw);
      if (channelId) deviceMessage(channelId, ws.raw, data);
    },
    close(ws) {
      const channelId = socketChannelIds.get(ws.raw);
      if (channelId) closeDevice(channelId, ws.raw);
      socketChannelIds.delete(ws.raw);
    },
  })
  // Hummingbird controller protocol, for direct and hub channels alike.
  .ws("/control/:key", {
    beforeHandle({ params, set }) {
      if (!channels.byControllerKey(params.key)) {
        set.status = 401;
        return "Unauthorized";
      }
    },
    open(ws) {
      const channel = channels.byControllerKey(ws.data.params.key);
      if (!channel) {
        ws.close(4002);
        return;
      }
      socketChannelIds.set(ws.raw, channel.id);
      openController(channel.id, ws.raw);
    },
    message(ws, data) {
      const channelId = socketChannelIds.get(ws.raw);
      if (channelId) void controllerMessage(channelId, ws.raw, data);
    },
    pong(ws) {
      const channelId = socketChannelIds.get(ws.raw);
      if (channelId) controllerPong(channelId, ws.raw);
    },
    close(ws) {
      const channelId = socketChannelIds.get(ws.raw);
      if (channelId) closeController(channelId, ws.raw);
      socketChannelIds.delete(ws.raw);
    },
  });
