import { createHash } from 'node:crypto';
import { parse, parseFragment, serialize } from 'parse5';
import sanitize from 'sanitize-html';

const textTags = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'figcaption']);
const interactive = new Set(['script', 'style', 'textarea', 'form', 'button', 'nav', 'header', 'footer', 'dialog']);
const previewBlocked = new Set(['script', 'base', 'iframe', 'object', 'embed']);
const textClasses = [
  'elementor-button-text', 'elementor-icon-list-text', 'timeline-item__card-title',
  'timeline-item__point-content--text', 'jet-toggle__label-text',
];
const attr = (node, name) => node.attrs?.find(attribute => attribute.name === name)?.value;
const writeAttr = (node, name, value) => {
  node.attrs = node.attrs.filter(attribute => attribute.name !== name);
  node.attrs.push({ name, value });
};
const children = node => node.childNodes ?? [];
const plain = node => node.nodeName === '#text' ? node.value : children(node).map(plain).join(' ');
const hasImage = node => node.tagName === 'img' || children(node).some(hasImage);
export const pageId = path => createHash('sha256').update(path).digest('hex').slice(0, 32);
export const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
export const videoTypes = new Set(['video/mp4', 'video/webm']);
export const mediaFields = new Set(['image', 'background', 'video']);
export const maxVideo = 50000000;

export function cleanLink(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  const link = value.trim();
  if (!link || /[\\\u0000-\u0020\u007f]/.test(link)) return null;
  if (/^(?:\/(?!\/)|#|mailto:[^?@]+@[^?@]+|tel:\+?[\d().-]+$)/i.test(link)) return link;
  try {
    const url = new URL(link);
    return url.protocol === 'https:' && !url.username && !url.password ? link : null;
  } catch {
    return null;
  }
}

export function cleanRichText(value) {
  if (typeof value !== 'string' || value.length > 12000) throw new Error('Texto demasiado largo.');
  return sanitize(value, {
    allowedTags: ['b', 'strong', 'em', 'i', 'u', 'br', 'a', 'span', 'sub', 'sup'],
    allowedAttributes: { a: ['href'] },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowProtocolRelative: false,
    nonTextTags: ['script', 'style', 'textarea', 'option', 'svg'],
  });
}

export function inspectPage(html, path, overrides = {}, options = {}) {
  const document = parse(html);
  const fields = {};
  const positions = new Map();
  const footerContacts = [];
  let changed = false;

  function dive(node, section, context) {
    if (interactive.has(node.tagName) || attr(node, 'data-olivia') !== undefined) return;
    section = attr(node, 'data-id') || attr(node, 'id') || section;
    if (node.tagName === 'main' || ['wp-page', 'single-post'].includes(attr(node, 'data-elementor-type'))) context = true;
    const isText = textTags.has(node.tagName) && (plain(node).trim() || attr(node, 'data-uvb-field')) && !hasImage(node);
    const src = attr(node, 'src');
    const isImage = node.tagName === 'img' && /^\/(?!\/)(?:official-assets|_astro|_cms)\//.test(src ?? '');

    if (context && (isText || isImage)) {
      const prefix = section + ':' + node.tagName;
      const index = positions.get(prefix) ?? 0;
      positions.set(prefix, index + 1);
      const key = pageId(path + ':' + prefix + ':' + index);
      fields[key] = { type: isImage ? 'image' : 'text', zone: node.tagName === 'h1' ? 'seo' : 'blue', value: isImage ? src : serialize(node), label: isImage ? attr(node, 'alt') || 'Imagen' : plain(node).trim().slice(0, 120), text: isText ? plain(node).trim() : undefined };
      const edit = overrides[key];
      if (edit?.type === fields[key].type) {
        if (isText) {
          node.childNodes = parseFragment(cleanRichText(edit.value)).childNodes;
          for (const child of node.childNodes) child.parentNode = node;
          changed = true;
        } else if (options.images?.has(edit.value)) {
          writeAttr(node, 'src', options.images.get(edit.value));
          node.attrs = node.attrs.filter(attribute => attribute.name !== 'srcset');
          changed = true;
        }
      }
      node.uvbPrimaryField = true;
      if (options.annotate) {
        writeAttr(node, 'data-uvb-field', key);
        writeAttr(node, 'data-uvb-zone', fields[key].zone);
      }
      return;
    }
    for (const child of children(node)) dive(child, section, context);
  }
  dive(document, 'content', false);

  // The older text and image keys remain stable even when links and labels are added.
  const extraPositions = new Map();
  function addField(node, section, type, value, marker) {
    const prefix = [section, node.tagName, type].join(':');
    const index = extraPositions.get(prefix) ?? 0;
    extraPositions.set(prefix, index + 1);
    const key = pageId(path + ':extra:' + prefix + ':' + index);
    fields[key] = { type, value, zone: type === 'text' || type === 'video' ? 'blue' : 'green' };
    const edit = overrides[key];
    if (edit?.type === type) {
      if (type === 'text') {
        node.childNodes = parseFragment(cleanRichText(edit.value)).childNodes;
        for (const child of node.childNodes) child.parentNode = node;
        changed = true;
      } else if (type === 'link') {
        const link = cleanLink(edit.value);
        if (link) {
          writeAttr(node, 'href', link);
          changed = true;
        }
      } else if (type === 'background') {
        const source = options.images?.get(edit.value);
        if (source) {
          const style = attr(node, 'style') ?? '';
          writeAttr(node, 'style', style + ';background-image:url("' + source + '")');
          changed = true;
        }
      } else if (type === 'video') {
        const source = options.images?.get(edit.value);
        if (source) {
          if (node.tagName === 'video') writeAttr(node, 'src', source);
          else {
            const existing = children(node).find(child => attr(child, 'data-uvb-uploaded') === key);
            if (existing) writeAttr(existing, 'src', source);
            else {
              const video = parseFragment('<video controls playsinline preload="metadata" style="display:block;width:100%;height:auto"></video>').childNodes[0];
              writeAttr(video, 'src', source);
              writeAttr(video, 'data-uvb-uploaded', key);
              video.parentNode = node;
              node.childNodes.push(video);
            }
          }
          changed = true;
        }
      } else if (typeof edit.value === 'string' && edit.value.length <= 240) {
        writeAttr(node, 'placeholder', edit.value);
        changed = true;
      }
    }
    if (options.annotate) {
      writeAttr(node, marker, key);
      if (marker !== 'data-uvb-video-slot') writeAttr(node, 'data-uvb-zone', fields[key].zone);
    }
  }

  function extras(node, section, parentField) {
    if (previewBlocked.has(node.tagName) || ['style', 'dialog'].includes(node.tagName) ||
        attr(node, 'data-olivia') !== undefined || attr(node, 'data-ht-wa') !== undefined) return;
    const base = attr(node, 'data-id') || attr(node, 'id');
    if (base) section = base;
    else if (['header', 'footer', 'nav'].includes(node.tagName)) section += ':' + node.tagName;
    const href = attr(node, 'href');
    const classes = attr(node, 'class')?.split(/\s+/) ?? [];
    if (node.tagName === 'video' && attr(node, 'data-uvb-uploaded') === undefined) {
      addField(node, section, 'video', attr(node, 'src') ?? '', 'data-uvb-video');
    }
    if (node.tagName === 'main' || classes.includes('e-parent')) {
      addField(node, section, 'video', '', 'data-uvb-video-slot');
    }
    if (node.tagName === 'a' && href && !href.startsWith('javascript:')) {
      addField(node, section, 'link', href, 'data-uvb-link');
    }
    const placeholder = attr(node, 'placeholder');
    if (['input', 'textarea'].includes(node.tagName) && placeholder !== undefined && attr(node, 'type') !== 'password') {
      addField(node, section, 'placeholder', placeholder, 'data-uvb-placeholder');
    }
    if (classes.includes('e-con') && /"background_background"\s*:\s*"classic"/.test(attr(node, 'data-settings') ?? '')) {
      addField(node, section, 'background', '', 'data-uvb-background');
    }
    const isLeafLabel = !children(node).some(child => child.tagName);
    const textField = !node.uvbPrimaryField && !parentField && (plain(node).trim() || attr(node, 'data-uvb-field')) &&
      ((isLeafLabel && ['a', 'label', 'button', 'li', 'caption'].includes(node.tagName)) ||
        textClasses.some(name => classes.includes(name)) ||
        (isLeafLabel && (classes.includes('jet-form-builder__label-text') || classes.includes('jet-toggle__label-text'))));
    if (textField) addField(node, section, 'text', serialize(node), 'data-uvb-field');
    for (const child of children(node)) extras(child, section, parentField || node.uvbPrimaryField || textField);
  }
  extras(document, 'site', false);

  const head = children(children(document).find(node => node.tagName === 'html') ?? {}).find(node => node.tagName === 'head');
  if (head) {
    for (const [name, label, max] of [['title', 'Título SEO', 160], ['description', 'Descripción SEO', 320]]) {
      const key = pageId(path + ':seo:' + name);
      let node = children(head).find(child => name === 'title' ? child.tagName === 'title' : child.tagName === 'meta' && attr(child, 'name') === name);
      fields[key] = { type: 'seo', zone: 'seo', value: node ? (name === 'title' ? plain(node) : attr(node, 'content') ?? '') : '', label, max };
      const edit = overrides[key];
      if (edit?.type === 'seo' && typeof edit.value === 'string' && edit.value.length <= max) {
        if (!node) {
          const shell = parse(name === 'title' ? '<title></title>' : '<meta name="description">');
          node = children(children(children(shell).find(child => child.tagName === 'html')).find(child => child.tagName === 'head'))[0];
          node.parentNode = head;
          head.childNodes.push(node);
        }
        if (name === 'title') node.childNodes = [{ nodeName: '#text', value: edit.value, parentNode: node }];
        else writeAttr(node, 'content', edit.value);
        const social = children(head).find(child => attr(child, 'property') === 'og:' + name);
        if (social) writeAttr(social, 'content', edit.value);
        changed = true;
      }
    }
  }

  function contactText(node, footer = false) {
    footer ||= node.tagName === 'footer';
    if (footer && node.tagName === 'span' && attr(node, 'class')?.split(' ').includes('elementor-icon-list-text')) {
      const text = plain(node).replace(/\s+/g, ' ').trim();
      if (text) footerContacts.push(text);
    }
    for (const child of children(node)) contactText(child, footer);
  }
  if (path === '/reynosa/' || path === '/reynosa/contacto/') contactText(document);

  const socialUrls = new Map([
    ['https://www.facebook.com/univalledelbravo/', 'facebook'],
    ['https://www.instagram.com/universidadvalledelbravo/', 'instagram'],
    ['https://www.linkedin.com/company/universidadvalledelbravo', 'linkedin'],
    ['https://www.tiktok.com/@univalledelbravo', 'tiktok'],
  ]);
  if (options.social?.size) {
    function syncLinks(node) {
      const href = attr(node, 'href');
      const profile = options.social.get(socialUrls.get(href));
      if (node.tagName === 'a' && profile?.startsWith('https://') && profile !== href) {
        writeAttr(node, 'href', profile);
        changed = true;
      }
      for (const child of children(node)) syncLinks(child);
    }
    syncLinks(document);
  }

  if (options.annotate) {
    function strip(node) {
      if (node.attrs) node.attrs = node.attrs.filter(({ name }) => !name.startsWith('on') && name !== 'srcdoc');
      if (node.childNodes) {
        node.childNodes = node.childNodes.filter(child => !previewBlocked.has(child.tagName));
        for (const child of node.childNodes) strip(child);
      }
    }
    strip(document);
  }
  return { html: changed || options.annotate ? serialize(document) : html, fields, footerContacts };
}
