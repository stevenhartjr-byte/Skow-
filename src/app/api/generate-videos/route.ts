import crypto from 'crypto';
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

function requireClientKey(req: Request): string | null {
  const raw = req.headers.get('x-client-id');
  if (typeof raw === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(raw.trim())) {
    return `cid:${raw.trim()}`;
  }
  return null;
}

function getVideoHmacKey(): Buffer {
  return crypto
    .createHash('sha256')
    .update(
      'amg-video-hmac:v1:' +
        (process.env.GEMINI_API_KEY || process.env.API_KEY || '') +
        ':' +
        (process.env.APPLET_ID || '')
    )
    .digest();
}

function signVideoOp(rawOpName: string, ownerKey: string): string {
  const sig = crypto
    .createHmac('sha256', getVideoHmacKey())
    .update(`op:${rawOpName}:${ownerKey}`)
    .digest('hex')
    .slice(0, 32);
  return `${rawOpName}.${sig}`;
}

function getAI() {
  const key = process.env.GEMINI_API_KEY || process.env.API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is required on the server.');
  return new GoogleGenAI({ apiKey: key });
}

export async function POST(req: Request) {
  try {
    const ownerKey = requireClientKey(req);
    if (!ownerKey) {
      return NextResponse.json({ error: 'Missing or invalid x-client-id header.' }, { status: 400 });
    }
    const ai = getAI();
    const { model, prompt, image, video, config } = stripHttpOptions(await req.json());
    const cleanModel = String(model || 'veo-3.1-fast-generate-preview').trim().replace(/^models\//, '');
    if (!/^veo-[a-zA-Z0-9._-]{1,64}$/.test(cleanModel)) {
      return NextResponse.json({ error: 'Disallowed video model.' }, { status: 400 });
    }
    if (video !== undefined && video !== null) {
      return NextResponse.json({ error: 'Video input is not supported.' }, { status: 400 });
    }
    const operation = await ai.models.generateVideos({ model: cleanModel, prompt, image, config });
    const rawOpName = typeof operation?.name === 'string' ? operation.name.trim() : '';
    if (!/^models\/[a-zA-Z0-9._-]{1,64}\/operations\/[a-zA-Z0-9_-]{1,128}$/.test(rawOpName)) {
      throw new Error('Upstream video service returned an invalid operation name.');
    }
    return NextResponse.json({
      name: signVideoOp(rawOpName, ownerKey),
      done: Boolean(operation.done),
      error: operation.error,
      metadata: operation.metadata,
    });
  } catch (error: any) {
    console.error('Error in /api/generate-videos:', error);
    return NextResponse.json({ error: error.message || String(error) }, { status: error?.status || 500 });
  }
}
