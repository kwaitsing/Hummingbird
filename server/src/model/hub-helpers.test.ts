import { describe, expect, test } from "bun:test";
import { imageLimit, readImage, validImage } from "./hub-image.m";
import { tallyVotes, voteDecided } from "./hub-vote.m";

describe("hub image validation", () => {
  test("requires matching content type and magic", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    expect(validImage("image/png", png)).toBe(true);
    expect(validImage("image/jpeg", png)).toBe(false);
    expect(validImage("image/png", png.slice(0, 3))).toBe(false);
    expect(validImage("image/jpeg", new Uint8Array([0xff, 0xd8, 0xff]))).toBe(true);
    expect(validImage("image/webp", new TextEncoder().encode("RIFF0000WEBP"))).toBe(true);
    expect(validImage("image/gif", png)).toBe(false);
  });

  test("limits the declared and actual body size", async () => {
    const oversized = new Uint8Array(imageLimit + 1);
    const request = (body: Uint8Array, length?: string) => new Request("http://localhost/", {
      method: "PUT",
      headers: { "content-type": "image/png", ...(length ? { "content-length": length } : {}) },
      body: new Blob([new Uint8Array(body)]),
    });
    await expect(readImage(request(new Uint8Array(0), String(imageLimit + 1)))).rejects.toMatchObject({ status: 413 });
    await expect(readImage(request(oversized))).rejects.toMatchObject({ status: 413 });
    await expect(readImage(request(new Uint8Array([0x89, 0x50, 0x4e, 0x47])))).resolves.toMatchObject({
      contentType: "image/png",
    });
  });
});

describe("hub vote tally", () => {
  test("majority (default): ties and no votes approve, and votes can be replaced", () => {
    const votes = new Map<string, boolean>();
    expect(tallyVotes(votes).result).toBe("approved");
    votes.set("a", false);
    expect(tallyVotes(votes).result).toBe("rejected");
    votes.set("b", true);
    expect(tallyVotes(votes)).toEqual({ approve: 1, reject: 1, result: "approved" });
    votes.set("a", true);
    expect(tallyVotes(votes)).toEqual({ approve: 2, reject: 0, result: "approved" });
  });

  test("veto: any reject rejects, no votes approve, and votes can be replaced", () => {
    const votes = new Map<string, boolean>();
    expect(tallyVotes(votes, "veto").result).toBe("approved");
    votes.set("a", true);
    votes.set("b", true);
    votes.set("c", false);
    expect(tallyVotes(votes, "veto")).toEqual({ approve: 2, reject: 1, result: "rejected" });
    votes.set("c", true);
    expect(tallyVotes(votes, "veto")).toEqual({ approve: 3, reject: 0, result: "approved" });
  });

  test("voteDecided: everyone connected voted, or any reject under veto; never with no masters", () => {
    const votes = new Map<string, boolean>([["a", true]]);
    expect(voteDecided(votes, ["a", "b"])).toBe(false);
    expect(voteDecided(votes, ["a"])).toBe(true);
    expect(voteDecided(new Map(), [])).toBe(false);
    votes.set("b", false);
    expect(voteDecided(votes, ["a", "b", "c"])).toBe(false);
    expect(voteDecided(votes, ["a", "b", "c"], "veto")).toBe(true);
    // Ballots of masters who left do not hold the vote open.
    expect(voteDecided(new Map([["a", true], ["gone", true]]), ["a"])).toBe(true);
  });
});
