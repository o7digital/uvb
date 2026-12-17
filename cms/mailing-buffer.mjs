import { createHash } from 'node:crypto';
import { buffer, channels, claim, connection, saveConnection, update } from './marketing.mjs';

const collection = '/items/uvb_mail_buffer';
const fail = (status, message) => Object.assign(new Error(message), { status, public: true });
const quote = JSON.stringify;
const postFields = 'id channelId text status dueAt assets { source }';
const responseFields = `... on PostActionSuccess { post { ${postFields} } } ... on MutationError { message }`;
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const image = value => {
  if (!value) return '';
  let url;
  try { url = new URL(value); } catch { throw fail(400, 'Indiquez une URL HTTPS pour le visuel.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2048) throw fail(400, 'Indiquez une URL HTTPS pour le visuel.');
  return url.href;
};
const socialText = event => event.socialText || [event.title, [event.date, event.venue].filter(Boolean).join(' · '), event.description, event.url].filter(Boolean).join('\n\n');
const assets = url => `assets:[${url ? `{image:{url:${quote(url)}}}` : ''}]`;
const remoteHash = post => hash([post.text.trim(), (post.assets ?? []).map(asset => asset.source)]);
const metadata = service => service === 'instagram' ? 'metadata:{instagram:{type:post,shouldShareToFeed:true}}'
  : service === 'facebook' ? 'metadata:{facebook:{type:post}}' : '';
const linkId = (organization, campaign, event, channel) => hash([organization, campaign, event, channel]);
const resultPost = (value, message) => {
  if (!value?.post?.id) throw fail(409, typeof value?.message === 'string' ? value.message.slice(0, 250) : message);
  return value.post;
};

async function listPosts(request, organization) {
  const posts = [];
  let cursor = '';
  // Follow the CRM's cursor contract so a partial response cannot be treated as a deletion.
  for (let page = 0; page < 50; page++) {
    const response = await request(`query { posts(first:100,${cursor ? `after:${quote(cursor)},` : ''}input:{organizationId:${quote(organization)}}) { edges { node { ${postFields} } } pageInfo { hasNextPage endCursor } } }`);
    posts.push(...response.posts.edges.map(edge => edge.node));
    if (!response.posts.pageInfo.hasNextPage) return posts;
    const next = response.posts.pageInfo.endCursor;
    if (!next || next === cursor) break;
    cursor = next;
  }
  throw fail(502, 'La pagination Buffer est incomplète.');
}

function statusFor(link, post) {
  const data = link.body;
  return {
    campaignId: data.campaignId, eventId: data.eventId, channelId: data.channelId, postId: data.postId,
    status: post?.status || 'missing', service: data.service, dueAt: post?.dueAt || null,
    text: post?.text || '', changedInBuffer: Boolean(post && remoteHash(post) !== data.remoteHash), syncedAt: data.syncedAt,
  };
}

async function saveLink(call, organization, linked, campaignId, eventId, channel, post, crmHash) {
  const id = linkId(organization, campaignId, eventId, channel.id);
  const body = { campaignId, eventId, channelId: channel.id, service: channel.service, postId: post.id, crmHash, remoteHash: remoteHash(post), syncedAt: new Date().toISOString() };
  const data = { id, organization, body };
  if (linked) await call(collection + '/' + id, { method: 'PATCH', body: data });
  else await call(collection, { method: 'POST', body: data });
  return data;
}

function customDue(value) {
  if (!/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(value ?? '')) throw fail(400, 'Indiquez une date et une heure de Mexico.');
  const due = new Date(value + ':00-06:00');
  if (!(due.getTime() > Date.now() + 60000)) throw fail(400, 'Choisissez une date future, heure de Mexico.');
  return due.toISOString();
}

async function schedule(call, request, workspace, campaigns, input) {
  const text = input?.text?.trim();
  if (!text || text.length > 10000 || !Array.isArray(input.channelIds) || !input.channelIds.length || input.channelIds.length > 25 ||
      !['queue', 'custom'].includes(input.mode)) throw fail(400, 'Ajoutez du texte et sélectionnez les réseaux destinataires.');
  const targets = [...new Set(input.channelIds)].map(id => workspace.channels.find(channel => channel.id === id));
  if (targets.some(channel => !channel)) throw fail(400, 'Choisissez les canaux autorisés du compte Buffer UVB.');
  const url = image(input.imageUrl);
  const dueAt = input.mode === 'custom' ? customDue(input.dueAt) : '';
  const linked = input.eventId ? campaigns.find(campaign => campaign.events.some(event => event.id === input.eventId)) : null;
  const created = [];
  const failed = [];
  for (const channel of targets) {
    const id = hash(['crm-buffer', workspace.organization.id, channel.id, input.eventId, text, url, input.mode, dueAt]);
    try {
      if (!url && channel.service.toLowerCase() === 'instagram') throw fail(400, 'Instagram exige un visuel.');
      const operation = dueAt ? `customScheduled,dueAt:${quote(dueAt)}` : 'addToQueue';
      if (!await claim(call, id, { provider: 'buffer', reference: input.eventId || 'mailing', target: channel.displayName || channel.name })) {
        throw fail(409, 'Action déjà enregistrée. Vérifiez la publication dans Buffer.');
      }
      try {
        const value = await request(`mutation { createPost(input:{channelId:${quote(channel.id)},text:${quote(text)},schedulingType:automatic,mode:${operation},saveToDraft:false,${metadata(channel.service.toLowerCase())} ${assets(url)}}) { ${responseFields} } }`);
        const post = resultPost(value.createPost, 'Buffer n’a pas confirmé la programmation.');
        await update(call, id, { status: post.status, remote_id: post.id });
        if (linked) {
          const priorId = linkId(workspace.organization.id, linked.id, input.eventId, channel.id);
          const existing = (await call(collection + '?filter[id][_eq]=' + priorId))[0];
          if (!existing) await saveLink(call, workspace.organization.id, null, linked.id, input.eventId, channel, post, hash([text, url]));
        }
        created.push({ channelId: channel.id, postId: post.id });
      } catch (error) {
        await update(call, id, { status: 'review' }).catch(() => {});
        throw error;
      }
    } catch (error) { failed.push({ channelId: channel.id, message: error.message }); }
  }
  return { created, failed };
}

async function sync(call, request, workspace, campaigns, persisted, posts) {
  const organization = workspace.organization.id;
  const targets = workspace.channels.filter(channel => ['facebook', 'instagram'].includes(channel.service.toLowerCase()));
  if (!targets.length) throw fail(409, 'Reliez Facebook ou Instagram à l’organisation Buffer UVB.');
  const byLink = new Map(persisted.map(link => [link.id, link]));
  const claimed = new Set(persisted.map(link => link.body.postId));
  const results = [];
  for (const campaign of campaigns) for (const event of campaign.events) for (const channel of targets) {
    const link = byLink.get(linkId(organization, campaign.id, event.id, channel.id));
    const meta = metadata(channel.service.toLowerCase());
    const item = { campaignId: campaign.id, eventId: event.id, channelId: channel.id };
    let post = link && posts.find(candidate => candidate.id === link.body.postId);
    try {
      if (link && !post) throw fail(409, 'Publication supprimée dans Buffer. Vérifiez le lien existant.');
      if (!link) {
        const possible = posts.filter(candidate => candidate.channelId === channel.id && !claimed.has(candidate.id) &&
          event.title && event.url && candidate.text.startsWith(event.title) && candidate.text.includes(event.url));
        const matches = possible.filter(candidate => candidate.dueAt?.slice(0, 7) === event.sortDate?.slice(0, 7));
        if (matches.length > 1 || (!matches.length && possible.some(candidate => !candidate.dueAt))) throw fail(409, 'Un ou plusieurs brouillons similaires sont à vérifier dans Buffer.');
        post = matches[0];
      }
      const text = socialText(event).trim();
      const url = image(event.imageUrl || event.posterUrl);
      if (!text || text.length > 10000) throw fail(400, 'Ajoutez le texte de publication.');
      if (!url && channel.service.toLowerCase() === 'instagram') throw fail(400, 'Instagram exige un visuel.');
      const desired = hash([text, url]);
      const localChanged = !link || desired !== link.body.crmHash;
      if (link && remoteHash(post) !== link.body.remoteHash) {
        results.push({ ...item, postId: post.id, status: post.status, action: localChanged ? 'conflict' : 'remote_changed',
          message: localChanged ? 'Les deux versions ont changé. Vérifiez le texte dans Buffer.' : 'Modification Buffer disponible à l’import.' });
        continue;
      }
      if (post && post.status !== 'draft' && localChanged) {
        if (!link) await saveLink(call, organization, null, campaign.id, event.id, channel, post, '');
        claimed.add(post.id);
        results.push({ ...item, postId: post.id, status: post.status, action: 'protected', message: 'Publication programmée ou publiée conservée.' });
        continue;
      }
      let action = 'unchanged';
      if (post && localChanged) {
        const value = await request(`mutation { editPost(input:{id:${quote(post.id)},text:${quote(text)},${meta} ${assets(url)}}) { ${responseFields} } }`);
        post = resultPost(value.editPost, 'Buffer a refusé la mise à jour.');
        action = link ? 'updated' : 'linked';
      } else if (!post) {
        const date = new Date(event.sortDate + 'T15:00:00Z');
        if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== event.sortDate) throw fail(400, 'Choisissez la date de cet événement.');
        const claimId = linkId(organization, campaign.id, event.id, channel.id);
        if (!await claim(call, claimId, { provider: 'buffer-sync', reference: campaign.id, target: channel.name })) {
          throw fail(409, 'Création déjà enregistrée. Vérifiez ce brouillon dans Buffer.');
        }
        try {
          const value = await request(`mutation { createPost(input:{channelId:${quote(channel.id)},text:${quote(text)},schedulingType:automatic,mode:customScheduled,dueAt:${quote(date.toISOString())},saveToDraft:true,${meta} ${assets(url)}}) { ${responseFields} } }`);
          post = resultPost(value.createPost, 'Buffer a refusé le brouillon.');
          await update(call, claimId, { status: 'draft', remote_id: post.id });
        } catch (error) {
          await update(call, claimId, { status: 'review' }).catch(() => {});
          throw error;
        }
        posts.push(post);
        action = 'created';
      }
      claimed.add(post.id);
      if (action !== 'unchanged') await saveLink(call, organization, link, campaign.id, event.id, channel, post, desired);
      results.push({ ...item, postId: post.id, status: post.status, action });
    } catch (error) {
      results.push({ ...item, postId: post?.id, action: 'conflict', message: error.message });
    }
  }
  return { ok: results.every(item => ['created', 'updated', 'unchanged', 'linked'].includes(item.action)), results, checkedAt: new Date().toISOString() };
}

export async function bufferMailingRoute(path, method, call, input, workspace) {
  const config = await connection(call, 'buffer');
  if (path === 'sync' && method === 'GET' && !config.token) return { posts: [], checkedAt: '' };
  const account = await channels(config);
  const organization = account.organization.id;
  const request = query => buffer(query, config);
  if (path === 'channels' && method === 'GET') return account;
  if (path === 'channels' && method === 'POST') {
    if (organization !== config.organization) await saveConnection(call, 'buffer', { ...config, organization });
    return account;
  }
  if (path === 'post' && method === 'POST') return schedule(call, request, account, await workspace.readCampaigns(), input);
  if (!(path === 'sync' && ['GET', 'POST'].includes(method)) && !(path === 'sync/import' && method === 'POST')) throw fail(404, 'Route Buffer inconnue.');
  const persisted = await call(collection + '?filter[organization][_eq]=' + encodeURIComponent(organization) + '&limit=-1');
  const posts = persisted.length || method === 'POST' ? await listPosts(request, organization) : [];
  const byPost = new Map(posts.map(post => [post.id, post]));
  if (path === 'sync' && method === 'GET') return { posts: persisted.map(link => statusFor(link, byPost.get(link.body.postId))), checkedAt: new Date().toISOString() };
  if (path === 'sync/import') {
    const link = persisted.find(row => row.body.postId === input?.postId);
    const post = byPost.get(input?.postId);
    if (!link || !post) throw fail(404, 'Publication Buffer introuvable.');
    // The editor saves the import first, then acknowledges that exact remote revision.
    const imageUrl = post.assets?.[0]?.source || '';
    if (input.acknowledge) {
      const campaign = (await workspace.readCampaigns()).find(row => row.id === link.body.campaignId);
      const event = campaign?.events.find(row => row.id === link.body.eventId);
      if (event?.socialText !== post.text || (event?.imageUrl || '') !== imageUrl) throw fail(409, 'La version Buffer a changé. Relancez l’import.');
      await call(collection + '/' + link.id, { method: 'PATCH', body: { body: { ...link.body, crmHash: hash([post.text.trim(), imageUrl]), remoteHash: remoteHash(post), syncedAt: new Date().toISOString() } } });
    }
    return { campaignId: link.body.campaignId, eventId: link.body.eventId, socialText: post.text, imageUrl };
  }
  if (!Array.isArray(input?.campaignIds) || !input.campaignIds.length || input.campaignIds.length > 12) throw fail(400, 'Choisissez les campagnes à synchroniser.');
  const campaigns = (await workspace.readCampaigns()).filter(campaign => input.campaignIds.includes(campaign.id) && workspace.campaignMonth(campaign) >= workspace.currentMonth());
  return sync(call, request, account, campaigns, persisted, posts);
}
