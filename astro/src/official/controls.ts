import { admissionsEmail } from '../lib/site';
import { mountDocumentViewer } from './document-viewer';

const caret = '<svg class="e-font-icon-svg e-fas-caret-down" viewBox="0 0 320 512" aria-hidden="true"><path d="M31.3 192h257.3c17.8 0 26.7 21.5 14.1 34.1L174.1 354.8c-7.8 7.8-20.5 7.8-28.3 0L17.2 226.1C4.6 213.5 13.5 192 31.3 192z"/></svg>';
const canonicalPath = (path: string) => path.replace(/\/$/, '') || '/';

const backgroundObserver = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    entry.target.classList.add('e-lazyloaded');
    backgroundObserver.unobserve(entry.target);
  }
}, { rootMargin: '200px 0px 200px 0px' });

for (const section of document.querySelectorAll('.e-con.e-parent:not(.e-lazyloaded)')) {
  backgroundObserver.observe(section);
}

for (const link of document.querySelectorAll<HTMLAnchorElement>('header nav a')) {
  if (link.origin === location.origin && canonicalPath(link.pathname) === canonicalPath(location.pathname) && !link.hash && link.getAttribute('href') !== '#') {
    link.classList.add('elementor-item-active');
    link.setAttribute('aria-current', 'page');
  }
}

for (const toggle of document.querySelectorAll<HTMLElement>('.elementor-menu-toggle')) {
  const nav = toggle.parentElement?.querySelector<HTMLElement>('nav.elementor-nav-menu--dropdown');
  if (!nav) continue;

  const setExpanded = (expanded: boolean) => {
    toggle.classList.toggle('elementor-active', expanded);
    toggle.setAttribute('aria-expanded', String(expanded));
    nav.setAttribute('aria-hidden', String(!expanded));
    nav.inert = !expanded;
    for (const link of nav.querySelectorAll<HTMLAnchorElement>('a[href], a[role="button"]')) {
      link.tabIndex = expanded ? 0 : -1;
    }
  };

  setExpanded(false);
  toggle.addEventListener('click', () => setExpanded(toggle.getAttribute('aria-expanded') !== 'true'));
  toggle.addEventListener('keydown', event => {
    if (['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      toggle.click();
    }
  });
  nav.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      setExpanded(false);
      toggle.focus();
    }
  });
}

for (const item of document.querySelectorAll<HTMLElement>('.elementor-nav-menu .menu-item-has-children')) {
  const link = item.querySelector<HTMLAnchorElement>(':scope > a');
  const menu = item.querySelector<HTMLElement>(':scope > ul');
  if (!link || !menu) continue;

  let arrow = link.querySelector<HTMLElement>('.sub-arrow');
  if (!arrow) {
    arrow = document.createElement('span');
    arrow.className = 'sub-arrow';
    arrow.innerHTML = caret;
    link.append(arrow);
  }
  link.classList.add('has-submenu');
  link.setAttribute('aria-haspopup', 'true');

  const placeholder = !link.hasAttribute('href') || link.getAttribute('href') === '#';
  if (placeholder) {
    link.setAttribute('role', 'button');
    link.tabIndex = 0;
  }

  if (item.closest('nav.elementor-nav-menu--dropdown')) {
    link.setAttribute('aria-expanded', 'false');
    link.addEventListener('click', event => {
      if (!placeholder && !arrow.contains(event.target as Node)) return;
      event.preventDefault();
      const expanded = menu.classList.toggle('expanded');
      link.setAttribute('aria-expanded', String(expanded));
    });
    if (placeholder) link.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        link.click();
      }
    });
  } else if (placeholder) {
    link.addEventListener('click', event => event.preventDefault());
  }
}

for (const control of document.querySelectorAll<HTMLElement>('.jet-toggle__control[aria-controls]')) {
  const panel = document.getElementById(control.getAttribute('aria-controls') ?? '');
  if (!panel) continue;

  const setExpanded = (expanded: boolean) => {
    control.setAttribute('aria-expanded', String(expanded));
    control.closest('.jet-toggle')?.classList.toggle('active-toggle', expanded);
    panel.setAttribute('aria-hidden', String(!expanded));
    panel.toggleAttribute('data-uvb-accordion', expanded);
    panel.hidden = !expanded;
  };

  setExpanded(control.getAttribute('aria-expanded') === 'true');
  control.addEventListener('click', () => setExpanded(panel.hidden));
  control.addEventListener('keydown', event => {
    if (['Enter', ' '].includes(event.key)) {
      event.preventDefault();
      control.click();
    }
  });
}

for (const carousel of document.querySelectorAll<HTMLElement>('.elementor-widget-loop-carousel')) {
  const wrapper = carousel.querySelector<HTMLElement>('.swiper-wrapper');
  if (!wrapper) continue;

  carousel.classList.add('uvb-carousel');
  const slide = (offset: number) => {
    const first = wrapper.querySelector<HTMLElement>('.swiper-slide');
    if (!first) return;
    const distance = first.offsetWidth + 15;
    const loop = wrapper.scrollWidth - wrapper.clientWidth;
    const left = wrapper.scrollLeft + offset * distance;
    wrapper.scrollTo({ left: left > loop + 3 ? 0 : left < -3 ? loop : left, behavior: 'smooth' });
  };
  carousel.querySelector('.elementor-swiper-button-next')?.addEventListener('click', () => slide(1));
  carousel.querySelector('.elementor-swiper-button-prev')?.addEventListener('click', () => slide(-1));
}

for (const form of document.querySelectorAll<HTMLFormElement>('[data-uvb-form]')) {
  const field = (name: string) => [...form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-field]')]
    .find(input => input.dataset.field === name);

  if (form.dataset.uvbForm === 'alumni') {
    const campus = field('form_fields[campus]');
    const level = field('form_fields[nivel_educativo]');
    const programmes = [...form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[id*="carrera"]')];
    const update = () => {
      const campusKey = campus?.value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, '_');
      const levelKey = level?.value.includes('Bachillerato') ? 'medio'
        : level?.value.includes('Licenciatura') ? 'superior'
        : level?.value.includes('Posgrado') ? 'posgrado' : '';
      const programme = campusKey === 'culiacan' || campusKey === 'los_mochis' ? campusKey : `${levelKey}_${campusKey}`;
      for (const input of programmes) {
        const visible = input.id === `form-field-carrera_${programme}` || input.id === `carrera_${programme}`;
        input.disabled = !visible;
        const group = input.closest('.elementor-field-group');
        if (group instanceof HTMLElement) group.hidden = !visible;
      }
    };
    campus?.addEventListener('change', update);
    level?.addEventListener('change', update);
    for (const radio of form.querySelectorAll<HTMLInputElement>('input[type=radio][data-field]')) {
      radio.addEventListener('change', () => {
        if (!radio.checked) return;
        for (const other of form.querySelectorAll<HTMLInputElement>('input[type=radio][data-field]')) {
          if (other !== radio && other.dataset.field === radio.dataset.field) other.checked = false;
        }
      });
    }
    update();
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    let status = form.querySelector<HTMLParagraphElement>('.uvb-form-status');
    if (!status) {
      status = document.createElement('p');
      status.className = 'uvb-form-status';
      status.setAttribute('role', 'status');
      form.append(status);
    }

    if (form.dataset.uvbForm !== 'admissions') {
      status.textContent = 'Este servicio aún no está conectado en esta versión.';
      return;
    }

    const data = [...form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input[data-field],select[data-field],textarea[data-field]')]
      .filter(input => !input.disabled && input.value.trim() && !['hidden', 'checkbox', 'submit', 'button'].includes(input.type))
      .map(input => {
        const label = input.labels?.[0]?.textContent?.trim() || input.getAttribute('placeholder') || input.getAttribute('aria-label') || input.dataset.field;
        return `${label}: ${input.value.trim()}`;
      });
    const draft = document.createElement('a');
    draft.href = `mailto:${admissionsEmail}?subject=${encodeURIComponent('Solicitud de información UVB Reynosa')}&body=${encodeURIComponent(data.join('\r\n'))}`;
    draft.textContent = 'Abrir borrador de correo';
    status.replaceChildren('La solicitud se envía desde tu aplicación de correo. ', draft);
    draft.click();
  });
}

for (const block of document.querySelectorAll<HTMLElement>('.epsv-container[data-pdf-url]')) {
  void mountDocumentViewer(block);
}

for (const video of document.querySelectorAll<HTMLVideoElement>('video[autoplay]')) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    video.autoplay = false;
    video.pause();
  }
}
