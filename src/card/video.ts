/**
 * The card video: every slide with its animation, encoded in the page (WebCodecs, through Mediabunny)
 * faster than real time. H.264 in MP4, which every social site takes, else VP9 in WebM.
 */
import {
  BufferTarget,
  CanvasSource,
  canEncodeVideo,
  Mp4OutputFormat,
  Output,
  Quality,
  WebMOutputFormat,
} from "mediabunny";
import { type Bars, drawFrame, snapshot } from "./draw";
import { FPS, frameAt, SLIDE_S, VIDEO_H, VIDEO_W } from "./motion";

export interface Video {
  blob: Blob;
  type: "video/mp4" | "video/webm";
}

/** No codec of the video can be encoded in this browser. */
export class NoEncoder extends Error {}

/** At most 8 Mbit/s: the slides are still most of the time, so a video of 24 s is far smaller. */
const quality = new Quality({ bitrate: 8e6 });

/**
 * Makes the video of the slides. A signal that aborts stops it with an AbortError; `onProgress`
 * gets the share of the frames done, 0 to 1.
 */
export async function makeVideo(
  slides: HTMLElement[],
  bars: Bars,
  num: (n: number, digits: number) => string,
  signal: AbortSignal,
  onProgress: (done: number) => void,
): Promise<Video> {
  const size = { width: VIDEO_W, height: VIDEO_H, frameRate: FPS, quality };
  const mp4 = await canEncodeVideo("avc", size);
  if (!mp4 && !(await canEncodeVideo("vp9", size))) throw new NoEncoder();
  const shots = slides.map((s) => snapshot(s, num));
  const canvas = document.createElement("canvas");
  canvas.width = VIDEO_W;
  canvas.height = VIDEO_H;
  const g = canvas.getContext("2d")!;
  const output = new Output({
    format: mp4 ? new Mp4OutputFormat() : new WebMOutputFormat(),
    target: new BufferTarget(),
  });
  // a key frame at each slide, so a player can seek to any slide
  const source = new CanvasSource(canvas, {
    codec: mp4 ? "avc" : "vp9",
    quality,
    keyFrameInterval: SLIDE_S,
  });
  output.addVideoTrack(source, { frameRate: FPS });
  await output.start();
  const total = shots.length * SLIDE_S * FPS;
  try {
    for (let f = 0; f < total; f++) {
      if (signal.aborted) throw new DOMException("The video was cancelled.", "AbortError");
      const { slide, k } = frameAt(f);
      drawFrame(g, shots, slide, k, bars, num);
      await source.add(f / FPS, 1 / FPS);
      onProgress((f + 1) / total);
    }
    await output.finalize();
  } catch (e) {
    // a cancel or a failure: close the encoder
    await output.cancel();
    throw e;
  }
  const type = mp4 ? "video/mp4" : "video/webm";
  return { blob: new Blob([output.target.buffer!], { type }), type };
}
