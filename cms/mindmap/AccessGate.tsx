import { useEffect, useState, type ReactNode } from 'react';
import type { Transport } from './Editor';

type Offer = { enabled: boolean; status: string; canManage: boolean; contactEmail: string };
const messages = {
  es: { title: 'Mapa mental', paid: 'Opción de pago', description: 'Organiza tus ideas en mapas visuales, conecta temas, dibuja y prepara borradores de contenido para tu equipo.', locked: 'Esta opción todavía no está activada en tu espacio.', quote: 'Solicita el precio a O7 Digital. El acceso se habilita después de confirmar el pago.', request: 'Solicitar activación', refresh: 'Comprobar activación', loading: 'Comprobando acceso…', manage: 'Gestionar accesos de clientes', subject: 'Activación del mapa mental' },
  fr: { title: 'Carte mentale', paid: 'Option payante', description: 'Organisez vos idées en cartes visuelles, reliez les sujets, dessinez et préparez des brouillons de contenu pour votre équipe.', locked: 'Cette option reste à activer dans votre espace.', quote: 'Demandez le tarif à O7 Digital. L’accès est débloqué après confirmation du paiement.', request: 'Demander l’activation', refresh: 'Vérifier l’activation', loading: 'Vérification de l’accès…', manage: 'Gérer les accès clients', subject: 'Activation de la carte mentale' },
  en: { title: 'Mind map', paid: 'Paid option', description: 'Organize ideas in visual maps, connect topics, draw and prepare content drafts for your team.', locked: 'This option has not been activated for your workspace.', quote: 'Request pricing from O7 Digital. Access is unlocked after payment is confirmed.', request: 'Request activation', refresh: 'Check activation', loading: 'Checking access…', manage: 'Manage customer access', subject: 'Mind map activation' },
};
export default function AccessGate({transport, children, brand, language = 'es', manageHref}: {transport: Transport; children: ReactNode; brand: string; language?: string; manageHref?: string}) {
  const copy = messages[language as keyof typeof messages] || messages.en;
  const [offer, setOffer] = useState<Offer | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void transport<Offer>('access').then(value => { if (active) setOffer(value); }).catch(e => { if (active) setError((e as Error).message); });
    return () => { active = false; };
  }, [transport, attempt]);
  const refresh = () => {setError(''); setOffer(null); setAttempt(value => value + 1);};
  if (error) return <section className="mindmap-access"><p role="alert">{error}</p><button onClick={refresh}>{copy.refresh}</button></section>;
  if (!offer) return <p role="status">{copy.loading}</p>;
  const management = offer.canManage && manageHref ? <p><a href={manageHref}>{copy.manage}</a></p> : null;
  if (offer.enabled) return <>{management}{children}</>;
  return <section className="mindmap-access" aria-labelledby="mindmap-access-title">
    <span className="mindmap-paid-badge">{copy.paid}</span>
    <h1 id="mindmap-access-title">{copy.title}</h1><p>{copy.description}</p><p><strong>{copy.locked}</strong></p><p>{copy.quote}</p>
    <div className="mindmap-access-actions"><a href={`mailto:${offer.contactEmail}?subject=${encodeURIComponent(`${copy.subject} · ${brand}`)}`}>{copy.request}</a><button onClick={refresh}>{copy.refresh}</button></div>{management}
  </section>;
}
