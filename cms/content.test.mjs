import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectPage } from './content.mjs';

const page = '/reynosa/admisiones/';
const original = '<html><head><title>Original UVB</title><meta property="og:title" content="Original UVB"></head><body><main><section><h1>Admisiones</h1><p>Texto</p><a href="/">Inicio</a><video src="/original.mp4"></video></section></main></body></html>';

test('classifies SEO, editable links, text and video with stable field identifiers', () => {
  const preview = inspectPage(original, page, {}, { annotate: true });
  const fields = Object.values(preview.fields);
  assert.equal(fields.find(field => field.text === 'Admisiones').zone, 'seo');
  assert.equal(fields.find(field => field.text === 'Texto').zone, 'blue');
  assert.equal(fields.find(field => field.type === 'link').zone, 'green');
  assert.equal(fields.filter(field => field.type === 'video').length, 2);
  assert.match(preview.html, /data-uvb-video-slot=/);
  assert.deepEqual(Object.keys(inspectPage(preview.html, page).fields), Object.keys(preview.fields));
});

test('publishes escaped SEO metadata and keeps a single uploaded video per slot', () => {
  const { fields } = inspectPage(original, page);
  const find = predicate => Object.keys(fields).find(key => predicate(fields[key]));
  const title = find(field => field.label === 'Título SEO');
  const description = find(field => field.label === 'Descripción SEO');
  const slot = find(field => field.type === 'video' && !field.value);
  const edits = {
    [title]: { type: 'seo', value: 'UVB <institucional>' },
    [description]: { type: 'seo', value: 'Conoce las admisiones' },
    [slot]: { type: 'video', value: 'uploaded' },
  };
  const options = { images: new Map([['uploaded', '/_cms/video.mp4']]) };
  const published = inspectPage(original, page, edits, options).html;
  assert.match(published, /<title>UVB &lt;institucional&gt;<\/title>/);
  assert.match(published, /name="description" content="Conoce las admisiones"/);
  assert.match(published, /\/\_cms\/video\.mp4/);
  assert.equal(inspectPage(published, page, edits, options).html.match(/data-uvb-uploaded=/g).length, 1);
});
