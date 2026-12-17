import type { AnnualEvent, BufferConfig } from './CampaignTools';

export type NewsletterEvent = AnnualEvent;
export type NewsletterCampaign = {
  id: string; month: string; year: number; status: string; lastVerified: string;
  subject: string; headline: string; preheader: string; eyebrow: string; body: string; bodyHtml?: string;
  heroImage: string; cta: string; ctaUrl: string; highlights: string[]; events: NewsletterEvent[];
  sendWindow: string; segment: string; goal: string;
  mailchimp: { campaignType: string; tags: string[]; mergeTags: Record<string, string>; utmCampaign: string };
};
export type MailchimpSetup = {
  provider: 'MAILCHIMP'; accountLabel: string; fromName: string; fromEmail: string; replyTo: string;
  reservationUrl: string; websiteUrl: string; address: string; phone: string; heroImage: string; gallery: string[];
  mailchimp: { apiKey: string; serverPrefix: string; audienceId: string; configured?: boolean };
  buffer: BufferConfig; newsletterCampaigns?: NewsletterCampaign[]; catalog?: AnnualEvent[];
  smtpConfigured?: boolean; revision: number;
};
export const uvbSite = 'https://uvb-fw23.vercel.app';
export const uvbHero = uvbSite + '/official-assets/957912c657-UVB26-Hero-Noticias1.webp';
export const campaignMonths = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const emptySetup: MailchimpSetup = {
  provider: 'MAILCHIMP', accountLabel: 'UVB', fromName: 'Universidad Valle del Bravo', fromEmail: '', replyTo: '',
  reservationUrl: uvbSite + '/reynosa/admisiones/', websiteUrl: uvbSite, address: '', phone: '', heroImage: uvbHero, gallery: [], revision: 0,
  mailchimp: { apiKey: '', serverPrefix: '', audienceId: '' }, buffer: { apiKey: '', organizationId: '' },
};
export function currentMonth(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit' }).formatToParts(now);
  return `${parts.find(part => part.type === 'year')!.value}-${parts.find(part => part.type === 'month')!.value}`;
}
export function campaignMonthKey(campaign: { month: string; year: number }) {
  const month = campaignMonths.indexOf(campaign.month.replace(/^\d+\s+/, ''));
  return month >= 0 && Number.isInteger(campaign.year) ? `${campaign.year}-${String(month + 1).padStart(2, '0')}` : '';
}
export function campaignsForBufferSync(campaigns: NewsletterCampaign[], now = new Date()) {
  const month = currentMonth(now);
  return campaigns.filter(campaign => campaignMonthKey(campaign) >= month)
    .sort((left, right) => campaignMonthKey(left).localeCompare(campaignMonthKey(right)));
}
export function bufferSyncBatches(campaignIds: string[]) {
  return Array.from({ length: Math.ceil(campaignIds.length / 12) }, (_, index) => campaignIds.slice(index * 12, (index + 1) * 12));
}
export function createMonthlyCampaign(monthKey: string, template?: NewsletterCampaign): NewsletterCampaign {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(monthKey)) throw new Error('Choisissez un mois valide.');
  const [year, index] = monthKey.split('-').map(Number);
  const month = campaignMonths[index - 1];
  return {
    id: `month-${monthKey}`, month, year, status: 'DRAFT', lastVerified: '',
    sendWindow: `${month} ${year}`, goal: '', segment: '', subject: `Boletín UVB · ${month} ${year}`, preheader: '',
    headline: `Noticias UVB · ${month}`, eyebrow: `Universidad Valle del Bravo · ${month} ${year}`,
    heroImage: template?.heroImage ?? '', body: '', cta: 'Conocer la UVB', ctaUrl: emptySetup.websiteUrl,
    highlights: [], events: [], mailchimp: { campaignType: 'regular', tags: ['newsletter'], mergeTags: {}, utmCampaign: `newsletter_${monthKey}` },
  };
}
export function hydrateCampaigns(value: unknown): NewsletterCampaign[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is NewsletterCampaign => row && typeof row.id === 'string' && typeof row.month === 'string' && Number.isInteger(row.year))
    .map(row => {
      const defaults = createMonthlyCampaign(campaignMonthKey(row) || currentMonth());
      return { ...defaults, ...row, events: Array.isArray(row.events) ? row.events : [], mailchimp: { ...defaults.mailchimp, ...row.mailchimp } };
    });
}
export function mergeCampaignsWithSeed(value: unknown): NewsletterCampaign[] {
  const saved = hydrateCampaigns(value);
  return saved.length ? saved : [createMonthlyCampaign(currentMonth())];
}
