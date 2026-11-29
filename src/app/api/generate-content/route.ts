import { NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';

function stripHttpOptions(val: any): any {
  if (!val || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map(stripHttpOptions);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(val)) {
    if (
      k === "httpOptions" ||
      k === "http_options" ||
      k === "__proto__" ||
      k === "constructor" ||
      k === "prototype" ||
      k === "cachedContent" ||
      k === "cached_content" ||
      k === "fileSearch" ||
      k === "file_search" ||
      k === "corpora" ||
      k === "semanticRetriever" ||
      k === "semantic_retriever"
    ) continue;
    if ((k === "fileData" || k === "file_data") && v && typeof v === "object") {
      const rawU = (v as any).fileUri ?? (v as any).file_uri;
      const u = typeof rawU === "string" ? rawU.trim() : "";
      if (!/^https:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//i.test(u)) continue;
    }
    out[k] = stripHttpOptions(v);
  }
  return out;
}


const MODEL_UPGRADES: Record<string, string> = {
  "gemini-2.5-flash": "gemini-3-flash-preview",
  "gemini-2.5-pro": "gemini-3.1-pro-preview",
  "gemini-2.5-pro-exp-03-25": "gemini-3.1-pro-preview",
  "gemini-3-pro-preview": "gemini-3.1-pro-preview",
  "gemini-2.0-flash": "gemini-3-flash-preview",
  "gemini-2.0-flash-exp": "gemini-3-flash-preview",
  "gemini-2.0-flash-preview-image-generation": "gemini-2.5-flash-image",
};

function resolveModel(model?: string): string {
  const clean = typeof model === 'string' ? model.trim().replace(/^models\//, '') : '';
  const resolved = clean ? (MODEL_UPGRADES[clean] || clean) : "gemini-3-flash-preview";
  if (!/^(gemini-|imagen-|veo-)[a-zA-Z0-9._-]{1,64}$/.test(resolved) || !resolved.startsWith('gemini-')) {
    const err: any = new Error('Disallowed model.');
    err.status = 400;
    throw err;
  }
  return resolved;
}

function getAI() {
  const key = process.env.GEMINI_API_KEY || process.env.API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is required on the server.');
  return new GoogleGenAI({ apiKey: key });
}

export async function POST(req: Request) {
  try {
    const ai = getAI();
    const { model, contents, config } = stripHttpOptions(await req.json());
    const response = await ai.models.generateContent({ model: resolveModel(model), contents, config });
    return NextResponse.json({
      text: response?.text ?? '',
      candidates: response?.candidates ?? [],
      functionCalls: response?.functionCalls ?? undefined,
      groundingMetadata: response?.candidates?.[0]?.groundingMetadata ?? undefined,
      usageMetadata: response?.usageMetadata ?? undefined,
    });
  } catch (error: any) {
    console.error('Error in /api/generate-content:', error);
    return NextResponse.json({ error: error.message || String(error) }, { status: error?.status || 500 });
  }
}
