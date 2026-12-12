/**
 * The playback clock for the recorded demo, separate from the page that draws it.
 *
 * A recording has one job: advance one frame at a time until the last, then stop. Keeping the reducer
 * pure means the auto-play timer, the next and back buttons and the step rail all move the same state.
 */
export interface PlaybackState {
  index: number;
  playing: boolean;
  /** True only once playback has reached the last frame on its own. */
  done: boolean;
}

export type PlaybackAction =
  | { type: "play" }
  | { type: "pause" }
  | { type: "advance" }
  | { type: "next" }
  | { type: "prev" }
  | { type: "restart" }
  | { type: "select"; index: number };

export function initialPlayback(): PlaybackState {
  return { index: 0, playing: false, done: false };
}

const clamp = (value: number, total: number): number => Math.max(0, Math.min(value, Math.max(total - 1, 0)));

export function playbackReducer(state: PlaybackState, action: PlaybackAction, total: number): PlaybackState {
  if (total <= 0) return { index: 0, playing: false, done: true };
  const last = total - 1;
  switch (action.type) {
    case "play":
      // Playing from the end starts the recording again, which is what a replay button should do.
      return state.index >= last ? { index: 0, playing: true, done: false } : { ...state, playing: true, done: false };
    case "pause":
      return { ...state, playing: false };
    case "advance":
      if (!state.playing) return state;
      if (state.index >= last) return { index: last, playing: false, done: true };
      return { ...state, index: state.index + 1, done: state.index + 1 === last };
    case "next":
      return { index: clamp(state.index + 1, total), playing: false, done: state.index + 1 >= last };
    case "prev":
      return { index: clamp(state.index - 1, total), playing: false, done: false };
    case "restart":
      return { index: 0, playing: false, done: false };
    case "select":
      return { index: clamp(action.index, total), playing: false, done: false };
  }
}

/** "2 of 7", one based on screen. */
export const frameLabel = (state: PlaybackState, total: number): string =>
  `${Math.min(state.index + 1, Math.max(total, 1))} of ${Math.max(total, 1)}`;
