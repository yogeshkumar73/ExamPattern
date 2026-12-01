import { GoogleGenAI } from "@google/genai";

const GEMINI_API_KEY =
  process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY || "";
const GEMINI_MODEL =
  process.env.GEMINI_MODEL || ["gemini-2.5", "flash"].join("-");
const OLLAMA_URL = process.env.OLLAMA_URL || "http://127.0.0.1:11434";
const OLLAMA_MODEL = process.env.INTERVIEW_OLLAMA_MODEL || "qwen3:4b";

export interface ConversationTurn {
  role: "user" | "assistant";
  content: string;
}

export function extractJsonFromModelText(raw: string): any | null {
  if (!raw) return null;
  const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1].trim() : cleaned;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  const firstBracket = candidate.indexOf("[");
  const lastBracket = candidate.lastIndexOf("]");

  let slice = "";
  if (firstBrace !== -1 && lastBrace > firstBrace && (firstBracket === -1 || firstBrace < firstBracket)) {
    slice = candidate.slice(firstBrace, lastBrace + 1);
  } else if (firstBracket !== -1 && lastBracket > firstBracket) {
    slice = candidate.slice(firstBracket, lastBracket + 1);
  }
  if (!slice) return null;
  try {
    return JSON.parse(slice);
  } catch {
    return null;
  }
}

export async function generateInterviewTextWithFallback(params: {
  systemPrompt: string;
  history?: ConversationTurn[];
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
  jsonMode?: boolean;
}): Promise<{ text: string; engine: string }> {
  const {
    systemPrompt,
    history = [],
    userPrompt,
    maxTokens = 450,
    temperature = 0.55,
    jsonMode = false,
  } = params;

  // 1. Primary: Google Gemini if key exists
  if (GEMINI_API_KEY) {
    try {
      const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });
      const contents = [
        ...history
          .filter((m) => m && typeof m.content === "string" && m.content.trim())
          .map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          })),
        {
          role: "user",
          parts: [{ text: userPrompt }],
        },
      ];

      const res = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents,
        config: {
          systemInstruction: systemPrompt,
          temperature,
          maxOutputTokens: maxTokens,
          ...(jsonMode ? { responseMimeType: "application/json" } : {}),
        },
      });

      const out = res.text?.trim();
      if (out) {
        return { text: out, engine: `gemini:${GEMINI_MODEL}` };
      }
    } catch (geminiErr) {
      console.warn("[InterviewAI] Gemini fallback triggered:", (geminiErr as any)?.message || geminiErr);
    }
  }

  // 2. Secondary: Local Ollama lightweight model (qwen3:4b)
  try {
    const messages = [
      { role: "system", content: systemPrompt },
      ...history
        .filter((m) => m && typeof m.content === "string" && m.content.trim())
        .map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: userPrompt },
    ];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35_000);
    const ollamaRes = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages,
        stream: false,
        think: false,
        ...(jsonMode ? { format: "json" } : {}),
        options: {
          temperature,
          num_predict: maxTokens,
        },
      }),
    });
    clearTimeout(timer);

    if (ollamaRes.ok) {
      const data = await ollamaRes.json();
      const out = String(data?.message?.content || "")
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .trim();
      if (out) {
        return { text: out, engine: `ollama:${OLLAMA_MODEL}` };
      }
    }
  } catch (ollamaErr) {
    console.warn("[InterviewAI] Ollama offline/skipped:", (ollamaErr as any)?.message || ollamaErr);
  }

  return { text: "", engine: "deterministic-fallback" };
}

export function extractKeywordsFromText(text: string, limit = 8): string[] {
  if (!text) return [];
  const stopWords = new Set([
    "about", "after", "again", "against", "because", "before", "being", "between",
    "could", "during", "every", "first", "found", "great", "having", "however",
    "important", "including", "large", "other", "should", "since", "small", "their",
    "there", "these", "thing", "think", "those", "through", "under", "using", "where",
    "which", "while", "with", "would", "system", "section", "paper", "question",
  ]);

  const counts = new Map<string, number>();
  const words = text.match(/\b[A-Za-z][A-Za-z0-9+#.-]{2,24}\b/g) || [];
  for (const w of words) {
    const clean = w.toLowerCase().replace(/[.,;:!?]+$/, "");
    if (clean.length < 3 || stopWords.has(clean)) continue;
    counts.set(clean, (counts.get(clean) || 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([term]) => term);
}
