import { describe, expect, test } from "bun:test";
import { pageInBackground } from "./alerts";

describe("web alerts", () => {
  test("show only while the page is hidden or unfocused", () => {
    expect(pageInBackground({ visibilityState: "visible", hasFocus: () => true })).toBe(false);
    expect(pageInBackground({ visibilityState: "visible", hasFocus: () => false })).toBe(true);
    expect(pageInBackground({ visibilityState: "hidden", hasFocus: () => false })).toBe(true);
  });
});
