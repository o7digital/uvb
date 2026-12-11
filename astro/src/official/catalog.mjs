import university from './pages.json' with { type: 'json' };
import tampico from './tampico-pages.json' with { type: 'json' };

export const studioPages = { ...university, ...tampico };
export const astroPages = process.env.UVB_TAMPICO_PREVIEW === 'true' ? studioPages : university;
