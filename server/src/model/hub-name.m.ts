const MAX_NAME_LENGTH = 32;
export const MAX_BRIDGE_DESCRIPTION_LENGTH = 200;
export const MAX_HUB_DESCRIPTION_LENGTH = 500;

// A bridge profile name is 1–32 characters (counted by code point) after trimming. Returns null for anything else.
export const parseBridgeName = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const name = value.trim();
  const length = Array.from(name).length;
  return length >= 1 && length <= MAX_NAME_LENGTH ? name : null;
};

// Control characters other than line feed and tab.
const FORBIDDEN_CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/;

// Free text for a description: trimmed, CRLF/CR become LF, at most `max` code points (0 clears it). Line breaks and
// tabs are allowed; other control characters are not. Returns null for anything else.
const parseDescription = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n?/g, "\n").trim();
  if (FORBIDDEN_CONTROL.test(text)) return null;
  return Array.from(text).length <= max ? text : null;
};

// A bridge (slave) profile description: 0–200 code points.
export const parseBridgeDescription = (value: unknown) => parseDescription(value, MAX_BRIDGE_DESCRIPTION_LENGTH);

// A hub channel description (dashboard): 0–500 code points.
export const parseHubDescription = (value: unknown) => parseDescription(value, MAX_HUB_DESCRIPTION_LENGTH);
