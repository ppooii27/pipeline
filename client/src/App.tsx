import { useEffect, useState, useRef } from "react";
import {
  getDefaultReactRealTimeVADOptions,
  useMicVAD,
  utils,
} from "@ricky0123/vad-react";

const vadOptions = {
  ...getDefaultReactRealTimeVADOptions("legacy"),
  positiveSpeechThreshold: 0.85, // ↑ sensitivity to human voice (default is 0.6)
  negativeSpeechThreshold: 0.15, // ↓ Lower tolerance for background noise  (default 0.4)
  minSpeechFrames: 2, // ↑ Require speech to last for x consecutive frames before detecting as speaking (default 5)
  redemptionFrames: 6, // ↑ Capture a few extra frames before ending speech detection to avoid flickering (default 10)
  userSpeakingThreshold: 0.8, // ↑ default 0.6
  startOnLoad: true,
  submitUserSpeechOnPause: true,
};

export default function App() {
  const wsRef = useRef<WebSocket | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  // Audio playback refs — accessible from both VAD callbacks and WS handler
  const audioQueueRef = useRef<Uint8Array[]>([]);
  const currentSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const isPlayingRef = useRef(false);

  const vad = useMicVAD({
    ...vadOptions,
    onSpeechStart: () => {
      console.log("User is speaking");

      // Send barge-in signal to server
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send("::interrupt::");
        console.log("Sent ::interrupt:: to server");
      }

      // Stop current audio playback
      if (currentSourceRef.current) {
        try { currentSourceRef.current.stop(); } catch {}
        currentSourceRef.current = null;
      }

      // Clear pending audio queue
      audioQueueRef.current.length = 0;
      isPlayingRef.current = false;
      setIsStreaming(false);
    },
    onSpeechEnd: (audio) => {
      const wav = utils.encodeWAV(audio);

      if (wsRef.current) {
        console.log("Sending data via WebSocket");
        wsRef.current.send(wav);
        setIsStreaming(true);
      } else {
        console.error("WebSocket not connected.");
      }
    },
  });

  useEffect(() => {
    vad.start(); //
    console.log("VAD started");

    const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = import.meta.env.DEV
      ? "ws://localhost:3000/ws"
      : `${wsProtocol}//${window.location.host}/ws`;
    wsRef.current = new WebSocket(wsUrl);
    wsRef.current.binaryType = "arraybuffer";
    wsRef.current.onopen = async () => {
      console.log("WebSocket connection established");
    };

    const audioCtx = new AudioContext({ sampleRate: 44100 });
    const queue = audioQueueRef.current;

    wsRef.current.onmessage = async (event) => {
      if (event.data === "::done::") {
        setIsStreaming(false);
        return;
      }

      // Ignore binary audio if we're not in streaming state (e.g. after barge-in)
      if (typeof event.data === "string") return;

      const chunk = new Uint8Array(
        event.data instanceof ArrayBuffer
          ? event.data
          : await event.data.arrayBuffer(),
      );
      queue.push(chunk);
      if (!isPlayingRef.current) playNext();
    };

    async function playNext() {
      if (queue.length === 0) {
        isPlayingRef.current = false;
        return;
      }
      isPlayingRef.current = true;

      const chunk = queue.shift()!;
      const audioBuffer = await audioCtx.decodeAudioData(
        chunk.buffer.slice(0) as ArrayBuffer,
      );

      const source = audioCtx.createBufferSource();
      currentSourceRef.current = source;
      source.buffer = audioBuffer;
      source.connect(audioCtx.destination);
      source.onended = () => {
        currentSourceRef.current = null;
        isPlayingRef.current = false;
        playNext();
      };
      source.start();
    }

    wsRef.current.onerror = (err) => {
      console.error("WebSocket error:", err);
    };

    wsRef.current.onclose = () => {
      console.warn("WebSocket closed, try reconnecting...");
      // TODO: Implement reconnection logic
    };

    return () => {
      vad.pause();
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  return (
    <div style={{ padding: 20 }}>
      <h1>VAD</h1>
      <p>Status: {isStreaming ? "Responding..." : "Listening"}</p>
      <button
        onClick={() => {
          vad.start();
          if (typeof AudioContext !== "undefined") {
            const ctx = new AudioContext();
            ctx.resume();
          }
        }}
      >
        Start
      </button>

      <button onClick={() => vad.pause()}>Pause</button>

      <input
        type="file"
        accept="audio/*,video/*"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file || !wsRef.current) return;
          const buf = await file.arrayBuffer();
          console.log("Sending test file:", file.name, buf.byteLength, "bytes");
          wsRef.current.send(buf);
          setIsStreaming(true);
        }}
      />
      <button
        onClick={async () => {
          if (!wsRef.current) return;

          // Always send interrupt before new request (server ignores if nothing active)
          wsRef.current.send("::interrupt::");
          if (currentSourceRef.current) {
            try { currentSourceRef.current.stop(); } catch {}
            currentSourceRef.current = null;
          }
          audioQueueRef.current.length = 0;
          isPlayingRef.current = false;
          console.log("Test audio: sending interrupt + new audio");

          const res = await fetch("/test-audio/hello.wav");
          const buf = await res.arrayBuffer();
          console.log("Sending hello.wav:", buf.byteLength, "bytes");
          wsRef.current.send(buf);
          setIsStreaming(true);
        }}
      >
        Send Test Audio
      </button>
    </div>
  );
}
