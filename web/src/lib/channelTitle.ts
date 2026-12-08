import { t } from "../i18n";
import type { ChannelState } from "./types";

// How the dashboard labels a channel. A single channel of an index has no name (the index shows its slave's profile),
// so it is labelled by its connected slave's name, or as a single channel while it has none.
export const channelTitle = (channel: ChannelState): string =>
  channel.name || channel.link?.name || t("index.singleChannel");
