import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { GenerateVideosOperation, GoogleGenAI } from '@google/genai';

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

function verifyVideoOp(signedOp: string, ownerKey: string): string | null {
  const match = /^(models\/[a-zA-Z0-9._-]{1,64}\/operations\/[a-zA-Z0-9_-]{1,128})\.([0-9a-f]{32})$/.exec(signedOp);
  if (!match) return null;
  const rawOpName = match[1];
  const sig = match[2];
  const expectedSig = crypto
    .createHmac('sha256', getVideoHmacKey())
    .update(`op:${rawOpName}:${ownerKey}`)
    .digest('hex')
    .slice(0, 32);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  return rawOpName;
}

function signVideoFile(rawFileId: string): string {
  const sig = crypto
    .createHmac('sha256', getVideoHmacKey())
    .update(`file:${rawFileId}`)
    .digest('hex')
    .slice(0, 32);
  return `${rawFileId}.${sig}`;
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
    const { name, operation: opInput } = stripHttpOptions(await req.json());
    const rawName = typeof opInput?.name === 'string' ? opInput.name : (typeof name === 'string' ? name : '');
    const signedOpName = rawName.trim();
    const rawOpName = verifyVideoOp(signedOpName, ownerKey);
    if (!rawOpName) {
      return NextResponse.json({ error: 'Video operation not found.' }, { status: 404 });
    }

    const opStub = new GenerateVideosOperation();
    opStub.name = rawOpName;
    const operation = await ai.operations.getVideosOperation({
      operation: opStub,
    });
    const serialized: any = {
      name: signedOpName,
      done: operation.done,
      error: operation.error,
      metadata: operation.metadata,
      response: operation.response ? JSON.parse(JSON.stringify(operation.response)) : undefined,
    };
    if (serialized.response?.generatedVideos) {
      for (const v of serialized.response.generatedVideos) {
        if (typeof v?.video?.uri === 'string' && !v.video.uri.startsWith('/api/')) {
          const parsed = new URL(v.video.uri);
          const m = /^\/v1beta\/files\/([a-zA-Z0-9_-]{1,128}):download$/.exec(parsed.pathname);
          if (m && !m[1].startsWith('environment-')) {
            const signedFile = signVideoFile(m[1]);
            v.video.uri = `/api/video-download?file=${encodeURIComponent(signedFile)}`;
          } else {
            delete v.video.uri;
          }
        }
      }
    }
    return NextResponse.json(serialized);
  } catch (error: any) {
    console.error('Error in /api/videos-operation:', error);
    return NextResponse.json({ error: error.message || String(error) }, { status: error?.status || 500 });
  }
}
