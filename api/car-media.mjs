import { handleUpload } from '@vercel/blob/client';
import { del, get, head, put, setTtl } from '@vercel/blob';
import { issuePairing, parseProof, relayPath, relayUrl, uploadRules, retainMedia } from '../lib/car-media.mjs';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST required.' });
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return res.status(503).json({ error: 'Vercel Blob is not connected yet. You can still paste a direct image link.' });
  const expectedOrigin = req.headers.host;
  if (req.headers.origin && req.headers.origin !== 'https://' + expectedOrigin &&
      !(process.env.NODE_ENV !== 'production' && req.headers.origin === 'http://' + expectedOrigin)) {
    return res.status(403).json({ error: 'Open Car Lockscreen before pairing.' });
  }
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (body?.action === 'pair') {
      return res.status(200).json(issuePairing(body.deviceSecret, body.kind, token));
    }
    if (body?.action === 'send' || body?.action === 'receive') {
      const pair = parseProof(body.proof, token);
      const path = relayPath(pair);
      if (body.action === 'send') {
        const url = relayUrl(body.url, pair);
        await put(path, JSON.stringify({ url }), { access: 'public', contentType: 'application/json',
          allowOverwrite: true, addRandomSuffix: false, ttlDays: 1, cacheControlMaxAge: 60 });
        return res.status(200).json({ sent: true });
      }
      const value = await get(path, { access: 'public', useCache: false });
      return res.status(200).json(value?.stream ? await new Response(value.stream).json() : { url: null });
    }
    if (body?.action === 'retain') {
      return res.status(200).json(await retainMedia(body, { head, setTtl, del }));
    }
    if (body?.type !== 'blob.generate-client-token') return res.status(400).json({ error: 'Unknown upload request.' });
    return res.status(200).json(await handleUpload({
      token, request: req, body,
      onBeforeGenerateToken: async (path, proof) => uploadRules(path, proof, token)
    }));
  } catch (error) {
    const message = /^(?:Scan a new QR code|QR code expired|Invalid pairing|Invalid image link|That upload does not match|Not a wallpaper)/.test(error.message)
      ? error.message : 'Could not complete the Vercel Blob request. Try again.';
    return res.status(400).json({ error: message });
  }
}
