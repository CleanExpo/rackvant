import { site, absolute } from '../lib/site.js';
export const prerender = true;
export function GET() {
  return new Response(site.live && site.hasDomain ? `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /thank-you/\nSitemap: ${absolute('/sitemap.xml')}\n` : 'User-agent: *\nDisallow: /\n', { headers: { 'Content-Type': 'text/plain' } });
}
