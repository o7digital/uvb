import programsData from '../data/programs.json';
import newsData from '../data/news.json';
import earlierCatalogue from '../data/earlier-catalogue.json';

export type Language = 'es' | 'en';
export type ContentBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'text'; html: string }
  | { kind: 'image'; src: string; alt: string }
  | { kind: 'link'; href: string; text: string }
  | { kind: 'anchor'; id: string }
  | { kind: 'timeline'; items: { label: string; title: string; html: string }[] };
export const productionOrigin = 'https://uvb.edu.mx';
export const reynosaPhone = '+528992930090';
export const admissionsEmail = 'admisiones@uvb.edu.mx';
export const whatsappNumber = '528992926512';
export const tampicoUrl = 'https://tampico.uvb.edu.mx/';

export function localizedPath(path: string, lang: Language) {
  return lang === 'en' && /^\/(?!\/|en(?:\/|$))/.test(path) ? '/en' + path : path;
}

export function whatsappUrl(lang: Language) {
  const message = lang === 'en'
    ? 'Hello, I would like more information about UVB.'
    : 'Hola, vi el sitio de la UVB. ¿Pueden compartir más información?';
  return `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`;
}

const translatedNames: Record<string, string> = {
  'administracion-de-negocios-internacionales': 'International Business Administration',
  'cirujano-dentista': 'Dental Surgery',
  'comercio-y-logistica-internacional': 'International Trade and Logistics',
  'contaduria-publica-y-finanzas': 'Public Accounting and Finance',
  derecho: 'Law',
  'diseno-y-comunicacion-grafica': 'Graphic Design and Communication',
  fisioterapia: 'Physical Therapy',
  'ingenieria-industrial-y-de-sistemas': 'Industrial and Systems Engineering',
  'logistica-y-transporte-de-mercancias': 'Freight Logistics and Transportation',
  medicina: 'Medicine',
  preparatoria: 'High School',
  psicologia: 'Psychology',
  'seguridad-e-higiene-industrial': 'Industrial Safety and Hygiene',
};

export interface Program {
  title: string;
  fullTitle: string;
  group: string;
  image: string;
  overview: string;
  rvoe: string | null;
  facts: Array<{ label: string; value: string }>;
  details: Array<{ title: string; html: string; details: Array<{ title: string; html: string }> }>;
  plan: Array<{ label: string; html: string }>;
}

export const programs: Record<string, Program> = programsData;
export const programEntries = Object.entries(programs);
export const earlierPrograms: Record<string, Partial<Record<Language, Program>>> = earlierCatalogue.programs;
export const news = Object.entries(newsData);

export function programName(slug: string, lang: Language) {
  return lang === 'en' ? translatedNames[slug] : programs[slug].title;
}

export function programPath(slug: string, lang: Language) {
  return localizedPath(`/reynosa/oferta-educativa/${slug}/`, lang);
}

export const socialLinks = [
  { title: 'Facebook', href: 'https://www.facebook.com/univalledelbravo/' },
  { title: 'Instagram', href: 'https://www.instagram.com/universidadvalledelbravo/' },
  { title: 'TikTok', href: 'https://www.tiktok.com/@univalledelbravo' },
  { title: 'LinkedIn', href: 'https://www.linkedin.com/company/universidadvalledelbravo' },
];
