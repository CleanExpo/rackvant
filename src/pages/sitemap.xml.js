import pages from '../data/pages.json';
import { site, absolute } from '../lib/site.js';
export const prerender = true;
const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
export function GET() {
  const urls = ['/', ...pages.filter(p => !p.noindex).map(p => p.path)];
  const body = '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + (site.live && site.hasDomain ? urls.map(path => `<url><loc>${escape(absolute(path))}</loc></url>`).join('') : '') + '</urlset>';
  return new Response(body, { headers: { 'Content-Type': 'application/xml' } });
}
