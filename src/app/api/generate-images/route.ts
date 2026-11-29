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


const ALLOWED_MODEL_RE = /^(?!.*\.\.)(?:models\/)?(?:gemini-|imagen-|veo-|lyria-|learnlm-|text-embedding-|gemini-embedding-)[a-zA-Z0-9._-]{1,64}$/;
function resolveModel(model: unknown, fallback: string): string {
  const clean = typeof model === "string" && model.trim() ? model.trim() : fallback;
  if (!ALLOWED_MODEL_RE.test(clean)) {
    const err: any = new Error("Disallowed Gemini model.");
    err.status = 400;
    throw err;
  }
  return clean;
}

function getAI() {
  const key = process.env.GEMINI_API_KEY || process.env.API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is required on the server.');
  return new GoogleGenAI({ apiKey: key });
}

export async function POST(req: Request) {
  try {
    const ai = getAI();
    const { model, prompt, config } = stripHttpOptions(await req.json());
    if (model !== undefined && model !== null) {
      const cleanModel = String(model).trim().replace(/^models\//, '');
      if (!/^(gemini-|imagen-)[a-zA-Z0-9._-]{1,64}$/.test(cleanModel)) {
        return NextResponse.json({ error: 'Disallowed image model.' }, { status: 400 });
      }
    }
    const numImages = Math.min(Math.max(1, Number(config?.numberOfImages) || 1), 4);
    const aspectRatio = config?.aspectRatio || '1:1';
    const generatedImages: Array<{ image: { imageBytes: string; mimeType: string } }> = [];
    for (let i = 0; i < numImages; i++) {
      const r = await ai.models.generateContent({
        model: 'gemini-2.5-flash-image',
        contents: { parts: [{ text: prompt }] },
        config: {
          imageConfig: { aspectRatio },
        },
      });
      const parts = r?.candidates?.[0]?.content?.parts || [];
      for (const p of parts) {
        if (p?.inlineData?.data) {
          generatedImages.push({
            image: {
              imageBytes: p.inlineData.data,
              mimeType: p.inlineData.mimeType || 'image/png',
            },
          });
          break;
        }
      }
    }
    return NextResponse.json({ generatedImages });
  } catch (error: any) {
    console.error('Error in /api/generate-images:', error);
    return NextResponse.json({ error: error.message || String(error) }, { status: error?.status || 500 });
  }
}
