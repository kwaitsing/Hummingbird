import { channels } from "@model/channel.m";
import { configVersion } from "@model/config.m";
import { emptySince } from "@model/index-room.m";
import { devicesOf, getRoom, readyBridges, readyControllers, DIRECT_LINK_KEY, type Device } from "@model/hub.m";

// Devices are exposed by value only. Links hold sockets, which must not reach JSON.
const publicDevice = (device: Device) => ({
  index: device.index,
  id: device.id,
  name: device.name,
  protocol: device.protocol,
  identifier: device.identifier,
  features: device.features,
});

export const dashboardState = {
  snapshot() {
    return {
      config: configVersion,
      channels: channels.all().map(channel => {
        const roomState = getRoom(channel.id);
        const directLink = roomState?.links.get(DIRECT_LINK_KEY);
        return {
          ...channel,
          // Temporary rooms: since when nobody has been connected (ms), or null; deleted after INDEX_ROOM_GRACE_MS.
          ...(channel.index !== undefined ? { emptySince: emptySince(channel) } : {}),
          link:
            channel.kind === "direct" && directLink?.ready
              ? { agent: directLink.agent, connectedAt: directLink.connectedAt }
              : null,
          controllers: roomState
            ? readyControllers(roomState).map(({ id, agent, connectedAt }) => ({ id, agent, connectedAt }))
            : [],
          devices: roomState ? [...roomState.devices.values()].map(publicDevice) : [],
          bridges:
            roomState && channel.kind === "hub"
              ? readyBridges(roomState).map(link => ({
                  id: link.bridgeId,
                  name: link.name,
                  description: link.description,
                  agent: link.agent,
                  connectedAt: link.connectedAt,
                  cover: link.cover !== null,
                  coverVersion: link.coverVersion,
                  punishing: link.punishment?.until() || null,
                  devices: devicesOf(roomState, link).map(publicDevice),
                }))
              : [],
        };
      }),
    };
  },
};
