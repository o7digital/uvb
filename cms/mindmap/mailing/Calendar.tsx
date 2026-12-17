import { useEffect, useState } from 'react';
import { mailingApi } from './api';
import type { NewsletterCampaign } from './campaignWorkspace';

type Post = { postId: string; dueAt: string | null; campaignId: string; eventId: string; status: string };
const mexicoDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Mexico_City' });
const mexicoTime = new Intl.DateTimeFormat('es-MX', { timeZone: 'America/Mexico_City', timeStyle: 'short', hourCycle: 'h23' });
const weekday = new Intl.DateTimeFormat('es-MX', { weekday: 'long', timeZone: 'UTC' });

export default function MarketingCalendar({ campaigns }: { campaigns: NewsletterCampaign[] }) {
  const [offset, setOffset] = useState(0);
  const [posts, setPosts] = useState<Post[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void mailingApi<{ posts: Post[] }>('/tenant/social/buffer/sync').then(value => {
      if (active) setPosts(value.posts);
    }).catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
  }, []);
  const monday = new Date(mexicoDate.format(new Date()) + 'T12:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7 + offset * 7);
  const entries = campaigns.flatMap(campaign => campaign.events.map(event => ({
    id: campaign.id + ':' + event.id, date: event.sortDate, title: event.title, detail: event.venue,
    type: event.category, href: /^https:\/\//i.test(event.url) ? event.url : undefined, time: '',
  })));
  for (const post of posts) {
    if (!post.dueAt || !['buffer', 'scheduled', 'sent'].includes(post.status)) continue;
    const event = entries.find(item => item.id === post.campaignId + ':' + post.eventId);
    if (!event) continue;
    const instant = new Date(post.dueAt);
    entries.push({ ...event, id: post.postId, date: mexicoDate.format(instant), time: mexicoTime.format(instant), type: 'Buffer' });
  }
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday);
    date.setUTCDate(date.getUTCDate() + index);
    const key = date.toISOString().slice(0, 10);
    return { day: weekday.format(date), date: key, events: entries.filter(event => event.date === key) };
  });
  const eventCount = days.reduce((total, day) => total + day.events.length, 0);

  return <>
    {error ? <p role="status" className="mb-4 text-sm text-amber-200">{error}</p> : null}
        <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.15em] text-slate-400">Planificación · {days[0].date} – {days.at(-1)?.date}</p>
            <h1 className="text-3xl font-semibold">Calendario de marketing</h1>
            <p className="mt-2 max-w-2xl text-sm text-slate-300">
              Eventos y publicaciones de la Universidad Valle del Bravo.
            </p>
          </div>
          <div className="flex flex-wrap gap-2"><button type="button" className="btn-secondary" onClick={() => setOffset(offset - 1)}>Semana anterior</button><button type="button" className="btn-secondary" onClick={() => setOffset(0)}>Hoy</button><button type="button" className="btn-secondary" onClick={() => setOffset(offset + 1)}>Semana siguiente</button></div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <div className="grid gap-4 md:grid-cols-3 2xl:grid-cols-7">
            {days.map((day) => (
              <div key={day.date} className="card min-h-48 p-4">
                <p className="text-sm font-semibold">{day.day}</p>
                <p className="mt-1 text-xs uppercase tracking-[0.12em] text-slate-400">{day.date}</p>
                <div className="mt-4 space-y-3">
                  {day.events.map((event) => (
                    <a
                      key={`${day.date}-${event.id}`}
                      href={event.href}
                      target="_blank"
                      rel="noreferrer"
                      className="block rounded-xl bg-white/5 p-3 ring-1 ring-white/10 transition hover:bg-white/10"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[color:var(--accent)]">{event.time}</span>
                        <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-slate-300">{event.type}</span>
                      </div>
                      <p className="mt-2 text-sm font-medium">{event.title}</p>
                      <p className="mt-1 text-xs leading-5 text-slate-400">{event.detail}</p>
                    </a>
                  ))}
                  {!day.events.length ? <p className="rounded-xl border border-dashed border-white/10 p-3 text-xs text-slate-500">Sin acción programada</p> : null}
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-4">
            <div className="card p-5">
              <p className="text-xs uppercase tracking-[0.15em] text-slate-400">Esta semana</p>
              <p className="mt-2 text-3xl font-semibold">{eventCount} acciones</p>
              <p className="mt-1 text-sm text-slate-400">{days.flatMap(day => day.events).filter(event => event.type === 'Buffer').length} publicaciones Buffer.</p>
            </div>

          </div>
        </div>
  </>;
}
