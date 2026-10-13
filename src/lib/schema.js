import { site, absolute } from './site.js';
export function schemaFor(page) {
  const org = { '@type': 'Organization', '@id': absolute('/#organization'), name: site.name, url: absolute('/'), logo: absolute('/images/rackvant-logo.svg'), description: 'Racking inspections, clear records and tracked actions.', ...(site.legalName ? { legalName: site.legalName } : {}), ...(site.email ? { email: site.email } : {}), ...(site.phone ? { telephone: site.phone } : {}), ...(site.abn ? { identifier: { '@type': 'PropertyValue', propertyID: 'ABN', value: site.abn } } : {}) };
  const web = { '@type': 'WebSite', '@id': absolute('/#website'), url: absolute('/'), name: site.name, inLanguage: 'en-AU', publisher: { '@id': org['@id'] } };
  const url = absolute(page.path);
  const document = { '@type': 'WebPage', '@id': url + '#webpage', url, name: page.title, description: page.description, inLanguage: 'en-AU', isPartOf: { '@id': web['@id'] }, ...(page.noindex ? {} : { about: { '@id': org['@id'] } }) };
  const graph = [org, web, document];
  if (page.path === '/about/') {
    graph.push({ '@type': 'Person', '@id': absolute('/about/#owner'), name: site.owner, jobTitle: 'Business owner', worksFor: { '@id': org['@id'] } });
    graph.push({ '@type': 'Organization', '@id': absolute('/about/#software-team'), name: site.developer, description: 'Software development team for RACKVANT.' });
    web.creator = { '@id': absolute('/about/#software-team') };
  }
  if (page.path !== '/') {
    const crumbs = [{ name: 'Home', path: '/' }, ...(page.path.startsWith('/guides/') && page.path !== '/guides/' ? [{ name: 'Guides', path: '/guides/' }] : []), { name: page.shortTitle || page.title, path: page.path }];
    graph.push({ '@type': 'BreadcrumbList', '@id': url + '#breadcrumbs', itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: absolute(c.path) })) });
    document.breadcrumb = { '@id': url + '#breadcrumbs' };
  }
  if (page.kind === 'guide') {
    graph.push({ '@type': 'Article', '@id': url + '#article', headline: page.heading, description: page.description, datePublished: site.date, dateModified: page.updated || site.date, mainEntityOfPage: { '@id': document['@id'] }, author: { '@id': org['@id'] }, publisher: { '@id': org['@id'] }, image: absolute('/images/' + (page.image || 'steel') + '-1280.jpg'), inLanguage: 'en-AU' });
  }
  if (page.kind === 'service' && site.serviceReady) graph.push({ '@type': 'Service', '@id': url + '#service', name: page.heading, serviceType: page.shortTitle, provider: { '@id': org['@id'] }, areaServed: site.areas.map(name => ({ '@type': 'Country', name })), url, description: page.description });
  if (page.path === '/about/') graph.push({ '@type': 'VideoObject', '@id': url + '#film', name: 'Introducing RACKVANT', description: 'The founding idea behind RACKVANT: racking inspections, clear records and tracked actions.', thumbnailUrl: absolute('/images/hero-1280.jpg'), uploadDate: '2026-10-11T20:30:00+10:00', duration: 'PT32.301S', contentUrl: absolute('/media/rackvant-brand-film-v1.mp4'), inLanguage: 'en-AU' });
  return { '@context': 'https://schema.org', '@graph': graph };
}
export const serialiseSchema = (data) => JSON.stringify(data).replace(/</g, '\\u003c');
