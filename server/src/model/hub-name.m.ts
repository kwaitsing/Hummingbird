const MAX_NAME_LENGTH = 32;

// A bridge profile name is 1–32 characters (counted by code point) after trimming. Returns null for anything else.
export const parseBridgeName = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const name = value.trim();
  const length = Array.from(name).length;
  return length >= 1 && length <= MAX_NAME_LENGTH ? name : null;
};
