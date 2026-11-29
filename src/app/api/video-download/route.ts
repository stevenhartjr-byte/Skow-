import crypto from 'crypto';
import { NextResponse } from 'next/server';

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

function verifyVideoFile(rawToken: string | null): string | null {
  if (!rawToken) return null;
  const cleaned = rawToken.split('&')[0].split('?')[0].trim();
  const match = /^([a-zA-Z0-9_-]{1,128})\.([0-9a-f]{32})$/.exec(cleaned);
  if (!match) return null;
  const rawFileId = match[1];
  const sig = match[2];
  if (rawFileId.startsWith('environment-')) return null;
  const expectedSig = crypto
    .createHmac('sha256', getVideoHmacKey())
    .update(`file:${rawFileId}`)
    .digest('hex')
    .slice(0, 32);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  return rawFileId;
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const rawFileId = verifyVideoFile(url.searchParams.get('file'));
    if (
      !rawFileId ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(rawFileId) ||
      rawFileId.startsWith('environment-')
    ) {
      return NextResponse.json({ error: 'Video not found' }, { status: 404 });
    }
    const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
    if (!apiKey) {
      return NextResponse.json({ error: 'API key is not configured' }, { status: 503 });
    }
    const canonicalUrl = `https://generativelanguage.googleapis.com/v1beta/files/${encodeURIComponent(rawFileId)}:download?alt=media`;
    const upstream = await fetch(canonicalUrl, {
      headers: { 'x-goog-api-key': apiKey },
      redirect: 'error',
    });
    if (!upstream.ok) {
      return NextResponse.json({ error: 'Failed to fetch video' }, { status: upstream.status === 404 ? 404 : 502 });
    }
    const fullBuf = Buffer.from(await upstream.arrayBuffer());
    const total = fullBuf.length;
    const baseHeaders: Record<string, string> = {
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    };
    const range = req.headers.get('range');
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m && m[1] ? parseInt(m[1], 10) : 0;
      let end = m && m[2] ? parseInt(m[2], 10) : total - 1;
      if (Number.isNaN(start)) start = 0;
      if (Number.isNaN(end) || end >= total) end = total - 1;
      if (start > end || start >= total) {
        return new Response(null, { status: 416, headers: { ...baseHeaders, 'Content-Range': `bytes */${total}` } });
      }
      return new Response(fullBuf.subarray(start, end + 1), {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': String(end - start + 1),
        },
      });
    }
    return new Response(fullBuf, {
      headers: { ...baseHeaders, 'Content-Length': String(total) },
    });
  } catch (error: any) {
    console.error('Error in /api/video-download:', error);
    return NextResponse.json({ error: 'Failed to download video' }, { status: 500 });
  }
}
