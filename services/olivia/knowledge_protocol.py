"""Pure knowledge validation and complete factual context; no network or model calls."""
import hashlib
import json
from datetime import datetime
from types import SimpleNamespace

LANGUAGES={'es','en','de','fr','it','sv','hu','hr','ru','zh-TW','ja'}

def canonical(value):
    return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(',',':'))

def validate_manifest(manifest):
    if not isinstance(manifest,dict) or manifest.get('schemaVersion')!=1:
        raise ValueError('Unsupported knowledge schema')
    documents=manifest.get('documents')
    catalog=manifest.get('catalog')
    if not isinstance(documents,list) or not 1<=len(documents)<=1000 or catalog != {}:
        raise ValueError('Invalid knowledge documents')
    revision=hashlib.sha256(canonical({k:manifest[k] for k in ['schemaVersion','documents','catalog']}).encode()).hexdigest()
    if manifest.get('revision')!=revision:
        raise ValueError('Knowledge checksum mismatch')
    published=datetime.fromisoformat(manifest.get('publishedAt','').replace('Z','+00:00'))
    if published.tzinfo is None:
        raise ValueError('Knowledge publication must be timezone-aware')
    ids=set()
    for doc in documents:
        if not isinstance(doc,dict) or not isinstance(doc.get('id'),str) or not 1<=len(doc['id'])<=128 or doc['id'] in ids:
            raise ValueError('Invalid or duplicate knowledge ID')
        ids.add(doc['id'])
        if not isinstance(doc.get('content'),str) or not doc['content'].strip() or len(doc['content'])>200000:
            raise ValueError('Invalid knowledge text')
        if not isinstance(doc.get('title'),str) or len(doc['title'])>255:
            raise ValueError('Invalid document title')
        if not isinstance(doc.get('source'),str) or len(doc['source'])>500 or not doc['source'].startswith('/') or doc['source'].startswith('//'):
            raise ValueError('Knowledge must refer to this website')
        if not isinstance(doc.get('metadata'),dict) or doc['metadata'].get('locale') not in LANGUAGES:
            raise ValueError('Invalid knowledge language')
    if len(canonical(manifest).encode())>2500000:
        raise ValueError('Knowledge is too large')
    return manifest

def publication(manifest):
    return datetime.fromisoformat(manifest['publishedAt'].replace('Z','+00:00'))

def statistics(manifest):
    return {'pages':len(manifest['documents'])}


def select_page_hits(hits,language,limit=10):
    """Prefer the visitor language, avoiding duplicate translations crowding context."""
    chosen={}
    for hit in hits:
        if hit.kind!='document' or hit.metadata.get('kind')!='page':
            continue
        section=hit.metadata.get('section','')
        locale=hit.metadata.get('locale','')
        priority=0 if locale==language else 1 if locale=='es' else 2 if locale=='en' else 3
        current=chosen.get(section)
        if current is None or priority<current[0]:
            chosen[section]=(priority,locale)
    selected=[]
    for hit in hits:
        if hit.kind!='document' or hit.metadata.get('kind')!='page':
            continue
        if hit.metadata.get('locale')!=chosen[hit.metadata.get('section','')][1]:
            continue
        selected.append(SimpleNamespace(kind='document',source=hit.source,content='Source: '+hit.source+'\n'+hit.content,metadata=hit.metadata))
        if len(selected)>=limit:break
    return selected
