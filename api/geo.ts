import type { VercelRequest, VercelResponse } from '@vercel/node';

/** País da visita (somente o código de duas letras). O IP não é lido, gravado nem devolvido. */
export default function handler(req: VercelRequest, res: VercelResponse) {
  if (!['GET', 'HEAD'].includes(req.method || 'GET')) return res.status(405).setHeader('Allow', 'GET, HEAD').end();
  const raw = req.headers['x-vercel-ip-country'];
  const code = String(Array.isArray(raw) ? raw[0] : raw || '').toUpperCase();
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  return res.status(200).json({ country: /^[A-Z]{2}$/.test(code) ? code : null });
}
