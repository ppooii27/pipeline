import { fileURLToPath } from "url";
import { readFileSync } from "fs";
import path from "node:path";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { serve } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import openai from "openai";
import config from "./config.ts";

import { GoogleGenAI, HarmCategory, HarmBlockThreshold } from "@google/genai";

const app = new Hono();
const client = new openai.OpenAI({
  apiKey: config.openaiKey,
});

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength
  ) as ArrayBuffer;
}

app.use(cors());

const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });

type GeminiMessage = {
  role: "user" | "model";
  parts: { text: string }[];
};

type MemoryEntry = {
  role: "user" | "model";
  parts: { text: string }[];
};

const memoryMap = new WeakMap<WebSocket, MemoryEntry[]>();

// Per-connection abort controller for barge-in support
const abortMap = new WeakMap<WebSocket, AbortController>();

function convertToOpenAIMessages(
  messages: MemoryEntry[]
): { role: "user" | "assistant"; content: string }[] {
  return messages.map((msg) => ({
    role: (msg.role === "model" ? "assistant" : msg.role) as "user" | "assistant",
    content: msg.parts.map((p) => p.text).join(""),
  }));
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const systemPrompt = readFileSync(path.join(__dirname, "prompts/system.md"), "utf-8");
const personaPrompt = readFileSync(path.join(__dirname, "prompts/persona.md"), "utf-8");

// Initialise Google GenAI setup
const ai = new GoogleGenAI({
  vertexai: true,
  project: config.gcpProject,
  location: config.gcpLocation,
});
const model = "gemini-2.0-flash-lite-001";
// Generation configuration for Google GenAI
const generationConfig = {
  maxOutputTokens: 4096,
  temperature: 0.35,
  topP: 1,
  seed: 0,
  safetySettings: [
    {
      category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,
      threshold: HarmBlockThreshold.BLOCK_NONE,
    },
    {
      category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
      threshold: HarmBlockThreshold.BLOCK_NONE,
    },
    {
      category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
      threshold: HarmBlockThreshold.BLOCK_NONE,
    },
    {
      category: HarmCategory.HARM_CATEGORY_HARASSMENT,
      threshold: HarmBlockThreshold.BLOCK_NONE,
    },
  ],
};

const WHISPER_SERVER_URL = process.env.WHISPER_SERVER_URL || "http://127.0.0.1:8001";
const PIPER_SERVER_URL = process.env.PIPER_SERVER_URL || "http://127.0.0.1:8002/synthesize";

async function synthesizeTTS(text: string): Promise<Buffer> {
  const sanitized = text.replace(/[^\w\s']/g, "").trim();
  if (sanitized.length === 0) {
    return Buffer.alloc(0);
  }

  const res = await fetch(PIPER_SERVER_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: sanitized }),
  });

  if (!res.ok) {
    throw new Error(`Piper server error: ${res.status}`);
  }

  return Buffer.from(await res.arrayBuffer());
}

const MAX_BUFFER_LENGTH = 200;

function extractSentences(buffer: string): { sentences: string[]; remainder: string } {
  const sentences: string[] = [];
  const regex = /[^.!?]*[.!?]+[\s]*/g;
  let match;
  let lastIndex = 0;

  while ((match = regex.exec(buffer)) !== null) {
    sentences.push(match[0].trim());
    lastIndex = regex.lastIndex;
  }

  let remainder = buffer.slice(lastIndex);

  if (remainder.length >= MAX_BUFFER_LENGTH) {
    const lastSpace = remainder.lastIndexOf(" ");
    if (lastSpace > 0) {
      sentences.push(remainder.slice(0, lastSpace).trim());
      return { sentences, remainder: remainder.slice(lastSpace + 1) };
    }
    sentences.push(remainder.trim());
    return { sentences, remainder: "" };
  }

  return { sentences, remainder };
}

async function processGeminiStreamWithTTS(
  contents: GeminiMessage[],
  ws: { send: (data: string | ArrayBuffer) => void },
  startTime: number,
  signal: AbortSignal
): Promise<string> {
  const req = {
    model: model,
    contents: contents,
    config: generationConfig,
  };

  console.log("Gemini stream request start (ms):", performance.now() - startTime);
  const streamingResp = await ai.models.generateContentStream(req);
  console.log("Gemini stream connected (ms):", performance.now() - startTime);

  let sentenceBuffer = "";
  let fullReplyText = "";
  let firstChunkTime = 0;

  // TTS queue: each sentence dispatched as a Promise<Buffer>
  // The sender loop runs concurrently with the Gemini consumer
  const ttsQueue: Promise<Buffer>[] = [];
  let geminiDone = false;

  // Sender loop: runs in parallel, sends audio as soon as each TTS completes
  const senderLoop = (async () => {
    let i = 0;
    while (true) {
      if (signal.aborted) {
        console.log("Sender loop aborted (barge-in)");
        break;
      }
      if (i < ttsQueue.length) {
        try {
          const audioBuffer = await ttsQueue[i];
          if (signal.aborted) break;
          if (audioBuffer.length > 0) {
            ws.send(toArrayBuffer(audioBuffer));
            if (i === 0) {
              console.log("First audio chunk latency (ms):", performance.now() - startTime);
            }
          }
        } catch (err) {
          if (signal.aborted) break;
          console.error(`TTS job ${i} failed:`, err);
        }
        i++;
      } else if (geminiDone) {
        break;
      } else {
        await new Promise((r) => setTimeout(r, 10));
      }
    }
  })();

  // Gemini consumer: buffers into sentences and dispatches TTS immediately
  for await (const chunk of streamingResp) {
    if (signal.aborted) {
      console.log("Gemini consumer aborted (barge-in)");
      break;
    }
    if (!chunk.text) continue;

    if (!firstChunkTime) {
      firstChunkTime = performance.now();
      console.log("Gemini first text chunk (ms):", firstChunkTime - startTime);
    }

    fullReplyText += chunk.text;
    sentenceBuffer += chunk.text;

    const { sentences, remainder } = extractSentences(sentenceBuffer);
    sentenceBuffer = remainder;

    for (const sentence of sentences) {
      if (sentence.trim().length === 0) continue;
      console.log("Dispatching TTS (ms):", (performance.now() - startTime).toFixed(0), sentence.slice(0, 60));
      ttsQueue.push(synthesizeTTS(sentence));
    }
  }

  if (!signal.aborted) {
    console.log("Gemini stream done (ms):", performance.now() - startTime);

    // Flush remaining buffer
    if (sentenceBuffer.trim().length > 0) {
      console.log("Dispatching TTS flush (ms):", (performance.now() - startTime).toFixed(0), sentenceBuffer.slice(0, 60));
      ttsQueue.push(synthesizeTTS(sentenceBuffer.trim()));
    }
  }

  geminiDone = true;
  await senderLoop;

  if (!signal.aborted) {
    ws.send("::done::");
  }
  return fullReplyText;
}

// https://hono.dev/helpers/websocket
app.get(
  "/ws",
  upgradeWebSocket(() => {
    return {
      onOpen(event, ws) {
        memoryMap.set(ws as any, []);
      },
      async onMessage(event, ws) {
        try {
          console.log("onMessage received:", typeof event.data === "string" ? event.data : `[binary ${(event.data as ArrayBuffer).byteLength} bytes]`);

          // Handle barge-in interrupt signal
          if (typeof event.data === "string" && event.data === "::interrupt::") {
            const prev = abortMap.get(ws as any);
            if (prev) {
              console.log("Barge-in: aborting current response");
              prev.abort();
              abortMap.delete(ws as any);
            } else {
              console.log("Barge-in: no active response to abort");
            }
            return;
          }

          const startTime = performance.now();

          // Abort any previous in-flight response before starting a new one
          const prevAbort = abortMap.get(ws as any);
          if (prevAbort) {
            console.log("New audio received: aborting previous response");
            prevAbort.abort();
          }
          const abortController = new AbortController();
          abortMap.set(ws as any, abortController);

          const useOpenAi = config.workflowMode === "openai";
          const arrayBuffer = event.data as ArrayBuffer;
          const base64Audio = Buffer.from(arrayBuffer).toString("base64");
          let replyText = "";
          const memory = memoryMap.get(ws as any) ?? [];
          let transcript = "";

          if (useOpenAi) {
            const openaiMessages = convertToOpenAIMessages(memory);
            const res = await client.chat.completions.create({
              model: "gpt-4o-mini-audio-preview-2024-12-17",
              messages: [
                { role: "system", content: systemPrompt },
                { role: "system", content: personaPrompt },
                ...openaiMessages,
                {
                  role: "user",
                  content: [
                    {
                      type: "input_audio",
                      input_audio: { data: base64Audio, format: "wav" },
                    },
                  ],
                },
              ],
              response_format: { type: "text" },
            });
            replyText = res.choices[0]?.message?.content ?? "";
            console.log("replyText:", replyText);

            if (!replyText) {
              console.error("No reply text received from OpenAI");
              return;
            }
          } else {
            // Local STT — send as multipart binary (faster than base64 JSON)
            const sttStartTime = performance.now();
            const audioBlob = new Blob([arrayBuffer], { type: "audio/wav" });
            const formData = new FormData();
            formData.append("audio", audioBlob, "audio.wav");
            const whisperRes = await fetch(
              `${WHISPER_SERVER_URL}/transcribe`,
              {
                method: "POST",
                body: formData,
              }
            );
            const result = await whisperRes.json() as { transcript: string };
            transcript = result.transcript;
            console.log("STT time(ms):", performance.now() - sttStartTime);
            console.log("transcript:", transcript);

            // LLM + TTS streaming pipeline
            const llmStartTime = performance.now();
            const contents: GeminiMessage[] = [
              {
                role: "model",
                parts: [{ text: systemPrompt }, { text: personaPrompt }],
              },
              ...memory.map((msg): GeminiMessage => ({
                role: msg.role,
                parts: msg.parts,
              })),
              {
                role: "user",
                parts: [{ text: transcript }],
              },
            ];

            replyText = await processGeminiStreamWithTTS(
              contents,
              ws,
              startTime,
              abortController.signal
            );

            console.log("LLM+TTS total time(ms):", performance.now() - llmStartTime);
          }

          // Clean up abort controller
          abortMap.delete(ws as any);

          // Only save to memory if response wasn't interrupted
          if (!abortController.signal.aborted && transcript) {
            memory.push({ role: "user", parts: [{ text: transcript }] });
            memory.push({ role: "model", parts: [{ text: replyText }] });
          } else if (abortController.signal.aborted) {
            console.log("Response was interrupted, skipping memory save");
          }
        } catch (err) {
          console.error("onMessage error:", err);
          try { ws.send("::done::"); } catch {}
        }
      },
      onClose(ws) {
        memoryMap.delete(ws as any);
      },
      onError(err) {
        console.error("WebSocket error:", err);
      },
    };
  })
);

const server = serve({ ...app, port: config.port });
injectWebSocket(server);

async function waitForPiper(maxRetries = 30, delayMs = 500) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const piperBase = PIPER_SERVER_URL.replace(/\/synthesize$/, "");
      const res = await fetch(`${piperBase}/health`);
      if (res.ok) {
        console.log("Piper TTS server ready");
        // Warm up the HTTP path
        await synthesizeTTS("warm up");
        console.log("Piper TTS warm-up complete");
        return;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, delayMs));
  }
  console.warn("Piper TTS server not available after retries");
}

async function warmUpGemini() {
  try {
    console.log("Warming up Gemini API...");
    const t0 = performance.now();
    const stream = await ai.models.generateContentStream({
      model: model,
      contents: [{ role: "user", parts: [{ text: "Hi" }] }],
      config: { maxOutputTokens: 5 },
    });
    // Consume the stream to fully establish the connection
    for await (const _chunk of stream) {
      // discard warm-up output
    }
    console.log(`Gemini warm-up complete (${(performance.now() - t0).toFixed(0)}ms)`);
  } catch (err) {
    console.warn("Gemini warm-up failed (non-fatal):", err);
  }
}

async function waitForWhisper(maxRetries = 30, delayMs = 500) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const res = await fetch(`${WHISPER_SERVER_URL}/health`);
      if (res.ok) {
        console.log("Whisper STT server ready");
        // Warm up with a tiny audio to trigger model initialization
        const silence = new Uint8Array(44); // minimal WAV header
        const blob = new Blob([silence], { type: "audio/wav" });
        const form = new FormData();
        form.append("audio", blob, "warmup.wav");
        try {
          await fetch(`${WHISPER_SERVER_URL}/transcribe`, { method: "POST", body: form });
        } catch {}
        console.log("Whisper STT warm-up complete");
        return;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, delayMs));
  }
  console.warn("Whisper STT server not available after retries");
}

server
  .on("error", (err) => console.error(err))
  .on("listening", () => {
    console.log(`Listening on port ${config.port}`);
    // Warm up all services in parallel
    Promise.all([waitForPiper(), waitForWhisper(), warmUpGemini()]).then(() => {
      console.log("All services warmed up and ready");
    });
  });
