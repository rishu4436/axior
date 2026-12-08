import { describe, expect, it } from "vitest";
import { voiceLang, voiceReducer, type VoiceEvent, type VoiceState } from "./voice";

const run = (evs: VoiceEvent[], s: VoiceState = "idle") => evs.reduce(voiceReducer, s);

describe("voice state (§5.3)", () => {
  it("partial then final transcript", () => {
    expect(run([{ type: "START" }, { type: "RESULT", final: false }])).toBe("transcribing");
    expect(run([{ type: "START" }, { type: "RESULT", final: false }, { type: "RESULT", final: true }, { type: "END" }])).toBe("stopped");
  });
  it("permission denied", () => expect(run([{ type: "START" }, { type: "ERROR", error: "not-allowed" }, { type: "END" }])).toBe("denied"));
  it("no match: ended without speech, or no-speech error", () => {
    expect(run([{ type: "START" }, { type: "END" }])).toBe("nomatch");
    expect(run([{ type: "START" }, { type: "ERROR", error: "no-speech" }, { type: "END" }])).toBe("nomatch");
  });
  it("user stop and navigation abort end in stopped", () => {
    expect(run([{ type: "START" }, { type: "STOP" }, { type: "END" }])).toBe("stopped");
    expect(run([{ type: "START" }, { type: "RESULT", final: false }, { type: "ERROR", error: "aborted" }, { type: "END" }])).toBe("stopped");
  });
  it("unsupported stays unsupported", () => expect(run([{ type: "UNSUPPORTED" }, { type: "START" }])).toBe("unsupported"));
  it("network error is an error, not a silent stop", () => expect(run([{ type: "START" }, { type: "ERROR", error: "network" }, { type: "END" }])).toBe("error"));
  it("language", () => { expect(voiceLang("en-IN")).toBe("en-IN"); expect(voiceLang("hi-IN")).toBe("en-IN"); expect(voiceLang("fr-FR")).toBe("en-US"); expect(voiceLang(undefined)).toBe("en-US"); });
});
