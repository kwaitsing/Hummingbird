import { expect, test } from "bun:test";
import { isShutterKey, type KeyLike } from "./shutter-keys";

const key = (over: Partial<KeyLike>): KeyLike => ({
  key: "AudioVolumeUp",
  repeat: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  target: { tagName: "BODY" },
  ...over,
});

test("remote keys fire the shutter", () => {
  for (const name of ["AudioVolumeUp", "AudioVolumeDown", "Camera", "Enter", " "]) expect(isShutterKey(key({ key: name }))).toBe(true);
  expect(isShutterKey(key({ target: null }))).toBe(true);
});

test("other keys, repeats and modifiers do not", () => {
  expect(isShutterKey(key({ key: "a" }))).toBe(false);
  expect(isShutterKey(key({ key: "Escape" }))).toBe(false);
  expect(isShutterKey(key({ repeat: true }))).toBe(false);
  expect(isShutterKey(key({ key: "Enter", ctrlKey: true }))).toBe(false);
  expect(isShutterKey(key({ key: " ", shiftKey: true }))).toBe(false);
});

test("Enter and Space are left to focused controls", () => {
  expect(isShutterKey(key({ key: "Enter", target: { tagName: "BUTTON" } }))).toBe(false);
  expect(isShutterKey(key({ key: " ", target: { tagName: "INPUT" } }))).toBe(false);
  expect(isShutterKey(key({ key: "Enter", target: { tagName: "DIV", isContentEditable: true } }))).toBe(false);
  expect(isShutterKey(key({ key: "AudioVolumeUp", target: { tagName: "BUTTON" } }))).toBe(true);
});
