import { collection } from "@hummingbird/core";
import type { ProfileStore, StoredProfile } from "./hub";

// The bridge profile in IndexedDB (one record). The cover is stored as a Blob.
const profiles = collection<StoredProfile>("profile");

export const profileStore: ProfileStore = {
  get: () => profiles.get("bridge"),
  put: (profile) => profiles.put("bridge", profile),
};
