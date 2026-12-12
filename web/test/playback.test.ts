import { describe, expect, it } from "vitest";
import { frameLabel, initialPlayback, playbackReducer } from "../src/lib/playback";

const TOTAL = 7;
const run = (actions: Parameters<typeof playbackReducer>[1][]) =>
  actions.reduce((state, action) => playbackReducer(state, action, TOTAL), initialPlayback());

describe("demo playback", () => {
  it("starts paused on the first frame", () => {
    expect(initialPlayback()).toEqual({ index: 0, playing: false, done: false });
    expect(frameLabel(initialPlayback(), TOTAL)).toBe("1 of 7");
  });

  it("advances one frame per tick and stops on the last frame", () => {
    let state = run([{ type: "play" }]);
    expect(state.playing).toBe(true);
    for (let i = 0; i < TOTAL; i++) state = playbackReducer(state, { type: "advance" }, TOTAL);
    expect(state).toEqual({ index: TOTAL - 1, playing: false, done: true });
    expect(frameLabel(state, TOTAL)).toBe("7 of 7");
  });

  it("does not advance while paused", () => {
    const state = playbackReducer(initialPlayback(), { type: "advance" }, TOTAL);
    expect(state.index).toBe(0);
  });

  it("replays from the start when play is pressed on the last frame", () => {
    const end = { index: TOTAL - 1, playing: false, done: true };
    expect(playbackReducer(end, { type: "play" }, TOTAL)).toEqual({ index: 0, playing: true, done: false });
  });

  it("clamps next and prev at the ends and pauses on manual moves", () => {
    let state = run([{ type: "play" }, { type: "prev" }]);
    expect(state).toEqual({ index: 0, playing: false, done: false });
    for (let i = 0; i < 20; i++) state = playbackReducer(state, { type: "next" }, TOTAL);
    expect(state.index).toBe(TOTAL - 1);
    state = playbackReducer(state, { type: "prev" }, TOTAL);
    expect(state.index).toBe(TOTAL - 2);
  });

  it("selects a frame from the rail and restarts cleanly", () => {
    const selected = playbackReducer(initialPlayback(), { type: "select", index: 4 }, TOTAL);
    expect(selected.index).toBe(4);
    const outOfRange = playbackReducer(selected, { type: "select", index: 99 }, TOTAL);
    expect(outOfRange.index).toBe(TOTAL - 1);
    expect(playbackReducer(outOfRange, { type: "restart" }, TOTAL)).toEqual(initialPlayback());
  });

  it("treats an empty recording as finished rather than a broken loop", () => {
    expect(playbackReducer(initialPlayback(), { type: "play" }, 0)).toEqual({ index: 0, playing: false, done: true });
  });
});
