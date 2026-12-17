const byId = id => document.getElementById(id);
const campusNames = { institutional: 'Inicio institucional', reynosa: 'Campus Reynosa', tampico: 'Campus Tampico' };
const campusPaths = { institutional: '/', reynosa: '/reynosa/', tampico: '/tampico/' };
const campusOf = path => path.startsWith('/reynosa/') ? 'reynosa' : path.startsWith('/tampico/') ? 'tampico' : 'institutional';
const caret = '<svg class="e-font-icon-svg e-fas-caret-down" viewBox="0 0 320 512" aria-hidden="true"><path d="M31.3 192h257.3c17.8 0 26.7 21.5 14.1 34.1L174.1 354.8c-7.8 7.8-20.5 7.8-28.3 0L17.2 226.1C4.6 213.5 13.5 192 31.3 192z"/></svg>';

function label(page) {
  const campus = campusOf(page.path);
  if (page.path === campusPaths[campus]) return campusNames[campus];
  return page.title.replace(/\s*[–|–-]\s*(?:UVB Universidad Valle del Bravo|Universidad Valle del Bravo|UVB Tampico).*$/i, '');
}

function category(path) {
  if (path === '/' || ['/reynosa/', '/tampico/'].includes(path)) return 'Inicio';
  if (/oferta-educativa|licenciaturas|educacion-continua|posgrados|certificaciones/.test(path)) return 'Oferta educativa';
  if (/admisiones|becas|contacto|exalumnos|gracias|biblioteca|login/.test(path)) return 'Admisiones y servicios';
  if (/aviso|reglamento|normatividad|acerca|nosotros/.test(path)) return 'Universidad';
  return 'Noticias y archivos';
}

function attachPreviewControls(doc, currentPath, destination) {
  doc.querySelectorAll('.e-con.e-parent').forEach(node => node.classList.add('e-lazyloaded'));
  doc.querySelectorAll('header nav a[href]').forEach(link => {
    const target = destination(link.getAttribute('href'));
    if (target?.path === currentPath && !target.hash) {
      link.classList.add('elementor-item-active');
      link.setAttribute('aria-current', 'page');
    }
  });

  function press(control, action) {
    control.addEventListener('click', event => {
      event.preventDefault();
      action();
    });
    if (!['BUTTON', 'INPUT'].includes(control.tagName) && !control.hasAttribute('href')) {
      control.tabIndex = 0;
      control.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        action();
      });
    }
  }

  for (const toggle of doc.querySelectorAll('.elementor-menu-toggle')) {
    const nav = toggle.parentElement?.querySelector('nav.elementor-nav-menu--dropdown');
    if (!nav) continue;
    function positionMenu() {
      const view = doc.defaultView;
      const top = Math.max(0, Math.round(toggle.getBoundingClientRect().bottom));
      // Elementor's original script aligns the mobile menu. The Studio frame
      // provides the equivalent alignment inside its own viewport.
      Object.assign(nav.style, {
        position: 'fixed', left: 'auto', right: '12px', top: top + 'px',
        width: Math.min(320, view.innerWidth - 24) + 'px',
        maxHeight: Math.max(100, view.innerHeight - top - 12) + 'px',
        overflowY: 'auto',
      });
    }
    function expand(open) {
      nav.inert = !open;
      nav.setAttribute('aria-hidden', String(!open));
      toggle.classList.toggle('elementor-active', open);
      toggle.setAttribute('aria-expanded', String(open));
      if (open) positionMenu();
    }
    expand(false);
    press(toggle, () => expand(toggle.getAttribute('aria-expanded') !== 'true'));
    nav.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      expand(false);
      toggle.focus();
    });
    doc.defaultView.addEventListener('resize', () => {
      if (toggle.getAttribute('aria-expanded') === 'true') positionMenu();
    });
  }

  for (const item of doc.querySelectorAll('.elementor-nav-menu .menu-item-has-children')) {
    const link = item.querySelector(':scope > a');
    const menu = item.querySelector(':scope > ul');
    if (!link || !menu) continue;
    let arrow = link.querySelector('.sub-arrow');
    if (!arrow) {
      arrow = doc.createElement('span');
      arrow.className = 'sub-arrow';
      arrow.innerHTML = caret;
      link.append(arrow);
    }
    link.classList.add('has-submenu');
    link.setAttribute('aria-haspopup', 'true');
    link.setAttribute('aria-expanded', 'false');
    const placeholder = !link.hasAttribute('href') || link.getAttribute('href') === '#';
    if (placeholder) link.setAttribute('role', 'button');
    const toggle = () => {
      const open = menu.classList.toggle('expanded');
      link.setAttribute('aria-expanded', String(open));
    };
    if (placeholder) {
      press(link, toggle);
      if (link.hasAttribute('href')) {
        link.addEventListener('keydown', event => {
          if (event.key === ' ') {
            event.preventDefault();
            toggle();
          }
        });
      }
    } else {
      arrow.addEventListener('click', event => {
        event.preventDefault();
        toggle();
      });
    }
    link.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        menu.classList.remove('expanded');
        link.setAttribute('aria-expanded', 'false');
      }
    });
  }

  for (const control of doc.querySelectorAll('.jet-toggle__control[aria-controls]')) {
    const panel = doc.getElementById(control.getAttribute('aria-controls'));
    if (!panel) continue;
    function expand(open) {
      control.setAttribute('aria-expanded', String(open));
      control.closest('.jet-toggle')?.classList.toggle('active-toggle', open);
      panel.setAttribute('aria-hidden', String(!open));
      panel.toggleAttribute('data-uvb-accordion', open);
      panel.hidden = !open;
    }
    expand(control.getAttribute('aria-expanded') === 'true');
    press(control, () => expand(panel.hidden));
  }

  for (const carousel of doc.querySelectorAll('.elementor-widget-loop-carousel')) {
    const wrapper = carousel.querySelector('.swiper-wrapper');
    const first = wrapper?.querySelector('.swiper-slide');
    if (!first) continue;
    carousel.classList.add('uvb-carousel');
    for (const [selector, direction] of [['.elementor-swiper-button-next', 1], ['.elementor-swiper-button-prev', -1]]) {
      const button = carousel.querySelector(selector);
      if (!button) continue;
      press(button, () => {
        const limit = wrapper.scrollWidth - wrapper.clientWidth;
        const left = wrapper.scrollLeft + direction * (first.offsetWidth + 15);
        wrapper.scrollTo({ left: left > limit + 3 ? 0 : left < -3 ? limit : left, behavior: 'smooth' });
      });
    }
  }
}

export function mountVisualEditor(screen, pages, { request, notice, markDirty, previewOrigin }) {
  const routes = new Map(pages.map(page => [page.path, page]));
  const pending = new Map();
  let page;
  let scope = 'institutional';
  let mode = 'navigate';
  let active;
  let selected;
  let anchor;
  let background;
  let scrollTo;
  let uploadTarget;
  let seoUntil = 0;
  let video;

  screen.innerHTML = `
    <div class="editor-header"><div><h1>Editor visual</h1><p id="editor-page-name" aria-live="polite"></p></div>
      <div class="tools editor-actions"><button id="save-page" type="button">Guardar borrador</button><button id="publish-page" type="button" class="secondary">Actualizar vista previa</button></div>
    </div>
    <div class="editor-zones" aria-label="Zonas de edición">
      <button type="button" class="zone-seo" id="open-seo">SEO · Acceso protegido</button>
      <span class="zone-green">Secciones y enlaces editables</span>
      <span class="zone-blue">Texto, imágenes y video</span>
      <button type="button" class="zone-blue" id="add-page-video">Subir video</button>
    </div>
    <section id="seo-panel" class="panel seo-panel" hidden>
      <h2>SEO de esta página</h2>
      <form id="unlock-seo"><label>Contraseña exclusiva de SEO<input name="password" type="password" autocomplete="off" required maxlength="512"></label><button type="submit">Desbloquear SEO</button></form>
      <div id="seo-fields" class="stack"></div>
    </section>
    <nav class="campus-tabs" aria-label="Campus">
      ${Object.entries(campusNames).map(([id, name]) => `<button type="button" class="secondary" data-campus="${id}">${name}</button>`).join('')}
    </nav>
    <div class="editor-nav">
      <div class="tools editor-modes" aria-label="Modo">
        <button type="button" class="secondary" data-mode="navigate" aria-pressed="true">Navegar</button>
        <button type="button" class="secondary" data-mode="edit" aria-pressed="false">Editar</button>
      </div>
      <details id="page-browser"><summary>Buscar página</summary>
        <label for="search-pages">Buscar en este campus</label><input id="search-pages" type="search" placeholder="Programa o página">
        <div id="page-results"></div>
      </details>
      <div class="tools editor-devices" aria-label="Tamaño del sitio">
        <button type="button" data-width="100%" aria-pressed="true" class="secondary">Ordenador</button>
        <button type="button" data-width="768px" aria-pressed="false" class="secondary">Tableta</button>
        <button type="button" data-width="390px" aria-pressed="false" class="secondary">Móvil</button>
      </div>
    </div>
    <p id="editor-help" class="editor-help"></p>
    <div class="editor-workarea">
      <div class="viewport" id="editor-viewport" aria-busy="true">
        <p class="preview-loading">Cargando página…</p>
        <iframe id="visual" title="Página editable de UVB" sandbox="allow-same-origin"></iframe>
      </div>
      <section id="editor-inspector" class="panel inspector" aria-label="Elemento seleccionado" hidden>
        <p id="selection-label"></p>
        <div id="format-text" class="tools" hidden>
          <button type="button" id="bold" class="secondary" aria-label="Negrita"><strong>B</strong></button>
          <button type="button" id="italic" class="secondary" aria-label="Cursiva"><em>I</em></button>
        </div>
        <button type="button" id="replace-image" class="secondary" hidden>Cambiar imagen</button>
        <button type="button" id="replace-background" class="secondary" hidden>Cambiar fondo</button>
        <button type="button" id="upload-video" class="zone-blue" hidden>Subir video MP4 o WebM</button>
        <label id="placeholder-editor" hidden>Texto de ayuda<input id="edit-placeholder" maxlength="240"></label>
        <label id="link-editor" hidden>Destino del enlace<input id="edit-link" type="text" maxlength="2048"></label>
        <button type="button" id="follow-link" class="secondary" hidden>Abrir página</button>
      </section>
    </div>
    <input type="file" id="image-file" accept="image/jpeg,image/png,image/webp,image/avif" hidden>
  `;

  const frame = byId('visual');
  const viewport = byId('editor-viewport');
  const choose = byId('image-file');
  const filter = byId('search-pages');
  const browse = byId('page-browser');
  const titles = byId('editor-page-name');
  const controls = ['save-page', 'publish-page'];

  function updateTitle() {
    const pagesWithChanges = pending.size;
    const changes = pagesWithChanges === 1 ? '1 página con cambios' : `${pagesWithChanges} páginas con cambios`;
    titles.textContent = label(page) + (pagesWithChanges ? ' · ' + changes : '');
    markDirty(Boolean(pagesWithChanges));
  }

  function remember(targetPage, key, type, value) {
    const edits = pending.get(targetPage.id) ?? new Map();
    edits.set(key, { type, value });
    pending.set(targetPage.id, edits);
    updateTitle();
  }

  function destination(href) {
    if (!href) return null;
    try {
      const url = new URL(href, new URL(page.path, previewOrigin));
      let path = url.pathname;
      if (url.hostname === 'tampico.uvb.edu.mx') path = '/tampico' + path;
      else if (![previewOrigin, 'https://uvb.edu.mx', 'https://www.uvb.edu.mx'].includes(url.origin)) {
        return ['https:', 'mailto:', 'tel:'].includes(url.protocol) ? { external: url.href } : null;
      }
      path = path.replace(/\/+$/, '') + '/';
      return routes.has(path) ? { path, hash: url.hash } : { external: url.href };
    } catch {
      return null;
    }
  }

  function follow(href) {
    const link = destination(href);
    if (link?.path) {
      if (link.path === page.path && link.hash) {
        jumpTo(link.hash);
      } else openPage(link.path, link.hash);
    } else if (link?.external) {
      window.open(link.external, '_blank', 'noopener,noreferrer');
    }
  }

  function jumpTo(hash) {
    if (!hash || hash === '#') return;
    try {
      const target = frame.contentDocument?.getElementById(decodeURIComponent(hash.slice(1)));
      if (target) {
        target.scrollIntoView({ block: 'start' });
        return;
      }
    } catch { /* Malformed fragments do not affect the editor. */ }
  }

  function listPages() {
    const terms = filter.value.toLocaleLowerCase();
    const groups = new Map();
    for (const item of pages) {
      if (campusOf(item.path) !== scope || !label(item).toLocaleLowerCase().includes(terms)) continue;
      const name = category(item.path);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(item);
    }
    const result = byId('page-results');
    result.replaceChildren();
    for (const [name, entries] of groups) {
      const heading = document.createElement('h2');
      heading.textContent = name;
      result.append(heading);
      for (const item of entries) {
        const choice = document.createElement('button');
        choice.type = 'button';
        choice.className = 'secondary';
        choice.textContent = label(item);
        if (item.id === page.id) choice.setAttribute('aria-current', 'page');
        choice.addEventListener('click', () => {
          browse.open = false;
          openPage(item.path);
        });
        result.append(choice);
      }
    }
    if (!groups.size) result.textContent = 'No se encontraron páginas.';
  }

  function setSelection(node, link, backdrop, media) {
    selected?.removeAttribute('data-uvb-selected');
    if (selected?.isContentEditable) selected.contentEditable = 'false';
    selected = node;
    anchor = link;
    background = backdrop;
    video = media;
    if (node?.dataset.uvbZone === 'seo' && seoUntil <= Date.now()) {
      selected = node = null;
      void showSeo().catch(error => notice(error.message, true));
    }
    const text = node?.hasAttribute('data-uvb-field') && node.tagName !== 'IMG';
    const image = node?.tagName === 'IMG';
    const placeholder = node?.hasAttribute('data-uvb-placeholder');
    const canEditLink = anchor?.hasAttribute('data-uvb-link');
    byId('editor-inspector').hidden = !selected && !anchor && !background && !video;
    byId('format-text').hidden = !text;
    byId('replace-image').hidden = !image;
    byId('replace-background').hidden = !background;
    byId('upload-video').hidden = !video;
    byId('placeholder-editor').hidden = !placeholder;
    byId('link-editor').hidden = !canEditLink;
    byId('follow-link').hidden = !anchor?.getAttribute('href');
    byId('follow-link').textContent = destination(anchor?.getAttribute('href'))?.path ? 'Abrir en el editor' : 'Abrir enlace';
    byId('edit-link').value = anchor?.getAttribute('href') ?? '';
    byId('edit-placeholder').value = selected?.getAttribute('placeholder') ?? '';
    byId('selection-label').textContent = image ? 'Imagen' : placeholder ? 'Campo del formulario' : text ? 'Texto seleccionado' : video ? 'Video de la sección' : anchor ? 'Enlace seleccionado' : 'Fondo de la sección';
    selected?.setAttribute('data-uvb-selected', '');
    if (text) {
      selected.contentEditable = 'true';
      selected.focus({ preventScroll: true });
    }
  }

  function setMode(next) {
    mode = next;
    if (active) active.documentElement.dataset.uvbStudioMode = mode;
    for (const control of screen.querySelectorAll('[data-mode]')) {
      control.setAttribute('aria-pressed', String(control.dataset.mode === mode));
    }
    setSelection(null, null);
    byId('editor-help').textContent = mode === 'edit'
      ? 'Haz clic en un texto, una imagen o un enlace para editarlo.'
      : 'Abre un campus o sigue los enlaces del sitio para llegar a la página que quieras editar.';
  }

  function openPage(path, hash = '', initial = false) {
    const next = routes.get(path);
    if (!next) return;
    setSelection(null, null);
    byId('seo-panel').hidden = true;
    scrollTo = initial ? 'campuses' : hash;
    page = next;
    scope = campusOf(path);
    active = null;
    viewport.setAttribute('aria-busy', 'true');
    frame.src = '/api/preview/' + page.id;
    for (const button of screen.querySelectorAll('[data-campus]')) {
      button.toggleAttribute('data-current', button.dataset.campus === scope);
      if (button.dataset.campus === scope) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
    filter.value = '';
    listPages();
    updateTitle();
  }

  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    if (!doc || !page || !doc.URL.endsWith('/api/preview/' + page.id)) return;
    const loadedPage = page;
    active = doc;
    const outline = doc.createElement('style');
    outline.textContent = `
      .elementor-nav-menu--main .sub-menu.expanded {display:block}
      html[data-uvb-studio-mode="edit"] :is([data-uvb-zone="green"],[data-uvb-video-slot]) {outline:2px dashed #13834f;outline-offset:-2px;cursor:pointer}
      html[data-uvb-studio-mode="edit"] [data-uvb-zone="blue"] {outline:2px solid #2458ce;outline-offset:2px;cursor:pointer}
      html[data-uvb-studio-mode="edit"] [data-uvb-zone="seo"] {outline:2px solid #c12033;outline-offset:3px;cursor:pointer}
      html[data-uvb-studio-mode="edit"] [data-uvb-selected] {outline-width:3px;cursor:text}
      html[data-uvb-studio-mode="edit"] [data-uvb-selected]:empty {min-height:1em}
      video[data-uvb-uploaded] {display:block;max-width:100%;height:auto;margin:1rem auto}
    `;
    doc.head.append(outline);
    doc.documentElement.dataset.uvbStudioMode = mode;
    const nodes = doc.querySelectorAll('[data-uvb-field], [data-uvb-link], [data-uvb-placeholder], [data-uvb-background]');
    const changes = pending.get(loadedPage.id);
    for (const node of nodes) {
      const edit = changes?.get(node.dataset.uvbField ?? node.dataset.uvbLink ?? node.dataset.uvbPlaceholder);
      if (edit?.type === 'text') node.innerHTML = edit.value;
      if (edit?.type === 'link') node.setAttribute('href', edit.value);
      if (edit?.type === 'placeholder') node.setAttribute('placeholder', edit.value);
      if (edit?.type === 'image') {
        node.src = location.origin + '/api/image/' + edit.value;
        node.removeAttribute('srcset');
      }
    }
    for (const [key, edit] of changes ?? []) {
      if (edit.type === 'video') {
        const node = doc.querySelector(`[data-uvb-video="${key}"], [data-uvb-video-slot="${key}"]`);
        if (node) showVideo(node, key, edit.value);
      }
      if (edit.type === 'link') doc.querySelector('[data-uvb-link="' + key + '"]')?.setAttribute('href', edit.value);
      if (edit.type === 'background') {
        const node = doc.querySelector('[data-uvb-background="' + key + '"]');
        if (node) node.style.backgroundImage = 'url("' + location.origin + '/api/image/' + edit.value + '")';
      }
    }
    attachPreviewControls(doc, page.path, destination);
    if (scrollTo === 'campuses') doc.querySelector('[data-id="d510808"]')?.scrollIntoView({ block: 'start' });
    else jumpTo(scrollTo);
    scrollTo = '';
    viewport.setAttribute('aria-busy', 'false');
    if (!nodes.length) notice('El contenido de esta página está disponible para navegar.', false);

    for (const viewer of doc.querySelectorAll('.epsv-container[data-pdf-url]')) {
      const link = doc.createElement('a');
      link.href = viewer.dataset.pdfUrl;
      link.textContent = 'Abrir PDF';
      viewer.replaceChildren(link);
    }
    doc.addEventListener('submit', event => event.preventDefault());
    doc.addEventListener('click', event => {
      const target = event.target.closest?.('*');
      if (!target) return;
      const link = target.closest('a[href]');
      const field = target.closest('[data-uvb-field], [data-uvb-placeholder]');
      if (event.defaultPrevented && !(mode === 'edit' && field)) return;
      if (link) event.preventDefault();
      const backdrop = target.closest('[data-uvb-background]');
      const media = target.closest('[data-uvb-video]') ?? target.closest('[data-uvb-video-slot]');
      if (mode === 'edit' && (field || link?.dataset.uvbLink || backdrop || media)) {
        if (field === selected && active.activeElement === field) return;
        setSelection(field, link, backdrop, media);
      } else if (link) follow(link.getAttribute('href'));
    });
    doc.addEventListener('paste', event => {
      if (mode !== 'edit' || !event.target.isContentEditable) return;
      event.preventDefault();
      doc.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
    });
    doc.addEventListener('drop', event => {
      if (mode === 'edit') event.preventDefault();
    });
    doc.addEventListener('input', event => {
      const field = event.target.closest('[data-uvb-field]');
      if (mode === 'edit' && field?.isContentEditable) {
        if (field.dataset.uvbZone === 'seo' && seoUntil <= Date.now()) {
          field.contentEditable = 'false';
          notice('El acceso SEO caducó. Vuelve a desbloquearlo.', true);
          return;
        }
        remember(loadedPage, field.dataset.uvbField, 'text', field.innerHTML);
      }
    });
  });

  for (const button of screen.querySelectorAll('[data-campus]')) {
    const path = campusPaths[button.dataset.campus];
    button.disabled = !routes.has(path);
    button.addEventListener('click', () => openPage(path));
  }
  for (const button of screen.querySelectorAll('[data-mode]')) {
    button.addEventListener('click', () => setMode(button.dataset.mode));
  }
  for (const control of screen.querySelectorAll('[data-width]')) {
    control.addEventListener('click', () => {
      frame.style.width = control.dataset.width;
      frame.style.maxWidth = '100%';
      for (const option of screen.querySelectorAll('[data-width]')) option.setAttribute('aria-pressed', String(option === control));
    });
  }
  for (const [id, command] of [['bold', 'bold'], ['italic', 'italic']]) {
    const button = byId(id);
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => {
      if (selected?.isContentEditable) active.execCommand(command);
    });
  }
  filter.addEventListener('input', listPages);
  byId('follow-link').addEventListener('click', () => follow(anchor?.getAttribute('href')));
  byId('edit-link').addEventListener('change', event => {
    const href = event.target.value.trim();
    if (!anchor || !destination(href) || /[\\\s]/.test(href) || href.startsWith('//')) {
      notice('Usa una dirección HTTPS o una ruta interna válida.', true);
      event.target.value = anchor?.getAttribute('href') ?? '';
      return;
    }
    anchor.setAttribute('href', href);
    remember(page, anchor.dataset.uvbLink, 'link', href);
    notice('');
  });
  byId('edit-placeholder').addEventListener('input', event => {
    if (!selected) return;
    selected.setAttribute('placeholder', event.target.value);
    remember(page, selected.dataset.uvbPlaceholder, 'placeholder', event.target.value);
  });
  byId('replace-image').addEventListener('click', () => {
    if (!selected || selected.tagName !== 'IMG') return;
    uploadTarget = { page, node: selected, key: selected.dataset.uvbField, type: 'image' };
    choose.accept = 'image/jpeg,image/png,image/webp,image/avif';
    choose.click();
  });
  byId('replace-background').addEventListener('click', () => {
    if (!background) return;
    uploadTarget = { page, node: background, key: background.dataset.uvbBackground, type: 'background' };
    choose.accept = 'image/jpeg,image/png,image/webp,image/avif';
    choose.click();
  });
  function chooseVideo(node) {
    if (!node) { notice('Abre una página y selecciona una sección disponible para video.', true); return; }
    uploadTarget = { page, node, key: node.dataset.uvbVideo ?? node.dataset.uvbVideoSlot, type: 'video' };
    choose.accept = 'video/mp4,video/webm';
    choose.click();
  }
  byId('upload-video').addEventListener('click', () => chooseVideo(video));
  byId('add-page-video').addEventListener('click', () => chooseVideo(video ?? active?.querySelector('[data-uvb-video-slot]')));

  function showVideo(node, key, id) {
    const element = node.tagName === 'VIDEO' ? node : node.querySelector(`[data-uvb-uploaded="${key}"]`) ?? node.ownerDocument.createElement('video');
    if (!element.parentNode) {
      element.dataset.uvbUploaded = key;
      element.controls = true;
      element.playsInline = true;
      node.append(element);
    }
    element.src = location.origin + '/api/media/' + id;
  }

  async function showSeo() {
    const target = page;
    byId('seo-panel').hidden = false;
    const data = await request('/api/seo/' + target.id);
    if (target !== page) return;
    seoUntil = data.until;
    const unlocked = seoUntil > Date.now();
    byId('unlock-seo').hidden = unlocked;
    const container = byId('seo-fields');
    container.replaceChildren();
    for (const field of data.fields) {
      const label = document.createElement('label');
      label.textContent = field.label;
      const control = document.createElement('input');
      control.maxLength = field.max;
      control.value = pending.get(target.id)?.get(field.key)?.value ?? field.value;
      control.readOnly = !unlocked;
      control.addEventListener('input', () => remember(target, field.key, 'seo', control.value));
      label.append(control);
      container.append(label);
    }
  }
  byId('open-seo').addEventListener('click', () => {
    if (!byId('seo-panel').hidden) byId('seo-panel').hidden = true;
    else void showSeo().catch(error => notice(error.message, true));
  });
  byId('unlock-seo').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    try {
      await request('/api/seo/access', Object.fromEntries(new FormData(form)));
      form.reset();
      await showSeo();
      notice('SEO desbloqueado durante 15 minutos.');
    } catch (error) { notice(error.message, true); }
  });
  choose.addEventListener('change', async () => {
    const file = choose.files[0];
    const target = uploadTarget;
    choose.value = '';
    if (!file || !target) return;
    const data = new FormData();
    data.set('file', file);
    try {
      if (target.type === 'video' && file.size > 50000000) throw new Error('Usa un video de hasta 50 MB.');
      const { id } = await request('/api/media', data);
      const src = location.origin + '/api/image/' + id;
      if (target.type === 'background') target.node.style.backgroundImage = 'url("' + src + '")';
      else if (target.type === 'video') showVideo(target.node, target.key, id);
      else {
        target.node.src = src;
        target.node.removeAttribute('srcset');
      }
      remember(target.page, target.key, target.type, id);
      notice(target.type === 'video' ? 'Video listo para guardar.' : 'Imagen lista para guardar.');
    } catch (error) {
      notice(error.message, true);
    }
  });

  async function save(publish) {
    const target = page;
    const snapshot = new Map(pending.get(target.id));
    for (const id of controls) byId(id).disabled = true;
    try {
      const result = await request('/api/pages/' + target.id, {
        revision: target.revision, changes: Object.fromEntries(snapshot), publish,
      });
      target.revision = result.revision;
      const latest = pending.get(target.id);
      for (const [key, edit] of snapshot) if (latest?.get(key) === edit) latest.delete(key);
      if (!latest?.size) pending.delete(target.id);
      updateTitle();
      notice(result.publication === 'queued' ? 'Cambios guardados. Se está preparando la vista previa.' :
        publish ? 'Contenido listo para el próximo despliegue de la vista previa.' : 'Borrador guardado en Directus.');
    } catch (error) {
      notice(error.message, true);
    } finally {
      for (const id of controls) {
        const button = byId(id);
        if (button) button.disabled = false;
      }
    }
  }

  byId('save-page').addEventListener('click', () => void save(false));
  byId('publish-page').addEventListener('click', () => void save(true));
  setMode('edit');
  openPage('/');
}
