// CRM Suites Mine admin/mail components, adapted to the authenticated UVB Studio workspace.
import { createRoot } from 'react-dom/client';
import Mailing from './mailing/Mailing';

export function mountMailing(container: HTMLElement, options: {
  campaignId?: string;
  view: 'mail' | 'buffer' | 'calendar';
  onDirty: (dirty: boolean) => void;
}) {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = '/mailing.css';
  const app = document.createElement('section');
  app.className = 'crm-mailing';
  shadow.append(stylesheet, app);
  container.append(host);
  const root = createRoot(app);
  root.render(<Mailing initialCampaignId={options.campaignId} initialView={options.view} onDirty={options.onDirty} />);
  return () => root.unmount();
}
