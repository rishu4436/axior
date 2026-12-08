/**
 * Voice input state (spec §5.3). Pure reducer over Web Speech API events, so every state is testable without a microphone.
 * The transcript only ever fills the editable input; nothing is sent or dispatched by voice.
 */
export type VoiceState = "idle" | "listening" | "transcribing" | "stopped" | "denied" | "unsupported" | "nomatch" | "error";
export type VoiceEvent =
  | { type: "START" } | { type: "RESULT"; final: boolean } | { type: "SPEECH_END" } | { type: "END" } | { type: "STOP" }
  | { type: "ERROR"; error: string } | { type: "UNSUPPORTED" };

export function voiceReducer(s: VoiceState, e: VoiceEvent): VoiceState {
  switch (e.type) {
    case "UNSUPPORTED": return "unsupported";
    case "START": return s === "unsupported" ? s : "listening";
    case "RESULT": return s === "listening" || s === "transcribing" ? (e.final ? "stopped" : "transcribing") : s;
    case "SPEECH_END": return s === "listening" || s === "transcribing" ? "transcribing" : s;
    case "STOP": return s === "listening" || s === "transcribing" ? "stopped" : s;
    case "ERROR":
      if (e.error === "not-allowed" || e.error === "service-not-allowed") return "denied";
      if (e.error === "no-speech") return "nomatch";
      if (e.error === "aborted") return s === "listening" || s === "transcribing" ? "stopped" : s;
      return "error";
    case "END":
      // Ended with nothing recognized while still listening → no match; otherwise keep the terminal state.
      return s === "listening" ? "nomatch" : s === "transcribing" ? "stopped" : s;
  }
}

export const VOICE_ACTIVE = (s: VoiceState) => s === "listening" || s === "transcribing";

export const VOICE_LABEL: Record<VoiceState, string> = {
  idle: "",
  listening: "Listening… tap the mic to stop.",
  transcribing: "Transcribing…",
  stopped: "Stopped. Review or edit the text, then press Send.",
  denied: "Microphone permission denied. You can type instead, or allow the microphone in your browser settings.",
  unsupported: "Voice input is not supported in this browser. Type your request instead.",
  nomatch: "No speech was recognized. Try again or type instead.",
  error: "Voice input stopped because of a browser speech-service error. Type your request instead.",
};

export const VOICE_DISCLOSURE = "Voice uses your browser's speech service, which may send audio to the browser vendor for processing. AXIOR does not store audio. The transcript is only placed in the box; nothing is sent until you press Send.";

/** Recognition language: en-IN for Indian English browsers, otherwise en-US. Hindi is not offered (not tested). */
export function voiceLang(navigatorLang: string | undefined): "en-IN" | "en-US" {
  return /^en-IN$/i.test(navigatorLang ?? "") || /^hi/i.test(navigatorLang ?? "") ? "en-IN" : "en-US";
}
