import { createHash } from 'node:crypto';
import { parse, parseFragment, serialize } from 'parse5';
import sanitize from 'sanitize-html';

const textTags = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'figcaption']);
const interactive = new Set(['script', 'style', 'textarea', 'form', 'button', 'nav', 'header', 'footer', 'dialog']);
const previewBlocked = new Set(['script', 'base', 'iframe', 'object', 'embed']);
const attr = (node, name) => node.attrs?.find(attribute => attribute.name === name)?.value;
const writeAttr = (node, name, value) => {
  node.attrs = node.attrs.filter(attribute => attribute.name !== name);
  node.attrs.push({ name, value });
};
const children = node => node.childNodes ?? [];
const plain = node => node.nodeName === '#text' ? node.value : children(node).map(plain).join(' ');
const hasImage = node => node.tagName === 'img' || children(node).some(hasImage);
export const pageId = path => createHash('sha256').update(path).digest('hex').slice(0, 32);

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
    const isText = textTags.has(node.tagName) && plain(node).trim() && !hasImage(node);
    const src = attr(node, 'src');
    const isImage = node.tagName === 'img' && /^\/(?!\/)(?:official-assets|_astro|_cms)\//.test(src ?? '');

    if (context && (isText || isImage)) {
      const prefix = section + ':' + node.tagName;
      const index = positions.get(prefix) ?? 0;
      positions.set(prefix, index + 1);
      const key = pageId(path + ':' + prefix + ':' + index);
      fields[key] = { type: isImage ? 'image' : 'text', value: isImage ? src : serialize(node), label: isImage ? attr(node, 'alt') || 'Imagen' : plain(node).trim().slice(0, 120), text: isText ? plain(node).trim() : undefined };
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
      if (options.annotate) writeAttr(node, 'data-uvb-field', key);
      return;
    }
    for (const child of children(node)) dive(child, section, context);
  }
  dive(document, 'content', false);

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
