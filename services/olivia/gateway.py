"""Olivia IA preview gateway over the Olivia 3.6 core recovered from the VPS."""
import hashlib
import hmac
import json
import os
import threading
import time
import uuid
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from pathlib import Path
from types import SimpleNamespace

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, text
from .chat_engine import generate
from . import channel_admin
from .db import engine, tenant_session
from .embeddings import get_provider
from .models import Audit, Conversation, Message
from . import knowledge_runtime as knowledge
from .knowledge_protocol import select_page_hits
from .vector_store import PgVectorStore

TENANT='uvb-dev'
LANGUAGES=r'^(es|en|de|fr|it|sv|hu|hr|ru|zh-TW|ja)$'
provider=get_provider()
store=PgVectorStore()
lock=threading.Lock()
limits=defaultdict(deque)
busy=set()


def seed():
    knowledge.initialize()
    knowledge.apply(json.loads(Path('/app/knowledge/manifest.json').read_text()),provider)
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE IF NOT EXISTS website_threads (id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'ai')"))
        connection.execute(text("ALTER TABLE website_threads ADD COLUMN IF NOT EXISTS site TEXT, ADD COLUMN IF NOT EXISTS page TEXT, ADD COLUMN IF NOT EXISTS channel TEXT, ADD COLUMN IF NOT EXISTS language TEXT, ADD COLUMN IF NOT EXISTS note TEXT NOT NULL DEFAULT ''"))
        connection.execute(text("CREATE TABLE IF NOT EXISTS website_visitor_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, content TEXT NOT NULL, language TEXT NOT NULL)"))
        connection.execute(text("CREATE TABLE IF NOT EXISTS website_operator_messages (id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, content TEXT NOT NULL)"))
        channel_admin.install(connection)


@asynccontextmanager
async def lifespan(app):
    seed()
    yield


app=FastAPI(title='Olivia IA — Olivia 3.6',version='3.6.0',lifespan=lifespan,docs_url=None,redoc_url=None,openapi_url=None)


class Body(BaseModel):
    model_config=ConfigDict(extra='forbid')
    conversation_id:str=Field(pattern=r'^[a-f0-9]{48}$')
    session_id:str=Field(pattern=r'^[a-f0-9]{32}$')
    client_hash:str=Field(pattern=r'^[a-f0-9]{64}$')
    # This is the website/interface locale, not a forced response language.
    language:str=Field(default='es',pattern=LANGUAGES)
    consent:bool


class Chat(Body):
    message:str=Field(min_length=1,max_length=4000)
    site:str|None=Field(default=None,pattern=r'^(institutional|reynosa|tampico)$')
    page:str|None=Field(default=None,pattern=r'^/(?:[a-zA-Z0-9_%.-][a-zA-Z0-9/_%.-]{0,398})?$')
    channel:str|None=Field(default=None,pattern=r'^(production|preview)$')
    title:str|None=Field(default=None,max_length=240)


class FollowUp(BaseModel):
    model_config=ConfigDict(extra='forbid')
    mode:str|None=Field(default=None,pattern=r'^(ai|manual|closed)$')
    note:str|None=Field(default=None,max_length=4000)
    reply:str|None=Field(default=None,min_length=1,max_length=4000)


class Stored(Body):
    content:str=Field(min_length=1,max_length=4000)
    model:str|None=None


def authorize(authorization):
    expected=os.getenv('UVB_OLIVIA_KEY','')
    if not expected or not hmac.compare_digest(authorization or '', 'Bearer '+expected):
        raise HTTPException(401,'Authentication required')


def authorize_inbox(authorization):
    expected=os.getenv('UVB_OLIVIA_INBOX_KEY','')
    if not expected or not hmac.compare_digest(authorization or '', 'Bearer '+expected):
        raise HTTPException(401,'Authentication required')


app.include_router(channel_admin.create_router(TENANT, authorize_inbox))


def thread_status(identifier):
    with engine.connect() as connection:
        return connection.execute(text('SELECT status FROM website_threads WHERE id=:id'),{'id':identifier}).scalar() or 'ai'


def reserve(body):
    now=time.monotonic()
    with lock:
        for key in list(limits):
            while limits[key] and limits[key][0]<now-60:
                limits[key].popleft()
            if not limits[key]:
                del limits[key]
        for key,cap in [('global',60),('session:'+body.session_id,12),('ip:'+body.client_hash,24)]:
            if len(limits[key])>=cap:
                raise HTTPException(429,'Please wait before sending another message')
        if body.conversation_id in busy or len(busy)>=3:
            raise HTTPException(429,'A reply is already being prepared')
        for key in ['global','session:'+body.session_id,'ip:'+body.client_hash]:
            limits[key].append(now)
        busy.add(body.conversation_id)


@app.get('/health')
def health():
    with engine.connect() as connection:
        connection.execute(text('SELECT 1'))
    return {'status':'ok','site':TENANT,'version':'3.6.0','provider_configured':bool(os.getenv('OPENAI_API_KEY')),'response_language_policy':'visitor-message',**knowledge.status()}


@app.get('/knowledge/status')
def knowledge_status(authorization:str|None=Header(None)):
    authorize(authorization)
    return knowledge.status()


@app.post('/knowledge/sync')
def knowledge_sync(manifest:dict,authorization:str|None=Header(None)):
    authorize(authorization)
    try:
        return knowledge.apply(manifest,provider)
    except ValueError:
        raise HTTPException(400,'Invalid published knowledge')


@app.get('/conversations/{identifier}')
def conversations(identifier:str,authorization:str|None=Header(None)):
    authorize(authorization)
    if len(identifier)!=48 or any(x not in '0123456789abcdef' for x in identifier):
        raise HTTPException(400,'Invalid conversation')
    with tenant_session(TENANT) as db:
        operators=channel_admin.channel_messages(db,TENANT,identifier,visitor=True)
    return {'configured':True,'status':thread_status(identifier),'messages':operators}


@app.get('/conversations/{identifier}/files/{file_id}')
def visitor_file(identifier:str,file_id:uuid.UUID,authorization:str|None=Header(None)):
    authorize(authorization)
    with tenant_session(TENANT) as db:
        channel_admin.require_thread(db,TENANT,identifier)
        return channel_admin.file_response(db,TENANT,file_id,identifier)


@app.get('/inbox')
def inbox(site:str='all', channel:str='all', authorization:str|None=Header(None)):
    authorize_inbox(authorization)
    if site not in ['all','institutional','reynosa','tampico','unassigned'] or channel not in ['all','production','preview','unassigned']:
        raise HTTPException(400,'Invalid inbox filter')
    with engine.connect() as connection:
        rows=connection.execute(text("""
            SELECT c.id, COALESCE(t.site, 'unassigned') AS site, t.page, COALESCE(t.channel, 'unassigned') AS channel,
            COALESCE(t.language, 'es') AS language, COALESCE(t.status, 'ai') AS mode, recent.content AS last_message, recent.created_at AS updated
            FROM conversations c LEFT JOIN website_threads t ON t.id=c.id
            JOIN LATERAL (SELECT content, created_at FROM messages WHERE tenant_id=c.tenant_id AND conversation_id=c.id
                AND role='user' ORDER BY id DESC LIMIT 1) recent ON true
            WHERE c.tenant_id=:tenant AND (:site='all' OR COALESCE(t.site,'unassigned')=:site)
                AND (:channel='all' OR COALESCE(t.channel,'unassigned')=:channel)
            ORDER BY recent.created_at DESC LIMIT 100
        """),{'tenant':TENANT,'site':site,'channel':channel}).mappings()
        return {'conversations':[dict(row, updated=row['updated'].replace(tzinfo=timezone.utc)) for row in rows]}


@app.api_route('/inbox/{identifier}', methods=['GET', 'PATCH'])
def inbox_conversation(identifier:str, data:FollowUp|None=None, authorization:str|None=Header(None)):
    authorize_inbox(authorization)
    with tenant_session(TENANT) as db:
        if not db.scalar(select(Conversation.id).where(Conversation.id==identifier,Conversation.tenant_id==TENANT)):
            raise HTTPException(404,'Conversation not found')
        if data:
            reply=(data.reply or '').strip()
            db.execute(text('INSERT INTO website_threads (id) VALUES (:id) ON CONFLICT (id) DO NOTHING'),{'id':identifier})
            mode='manual' if reply else data.mode
            db.execute(text('UPDATE website_threads SET status=COALESCE(:mode,status),note=COALESCE(:note,note) WHERE id=:id'),{'id':identifier,'mode':mode,'note':data.note})
            if reply:
                db.add(Message(tenant_id=TENANT,conversation_id=identifier,role='operator',content=reply))
            db.commit()
        row=db.execute(text('SELECT status AS mode, note, site, page, channel FROM website_threads WHERE id=:id'),{'id':identifier}).mappings().first()
        messages=list(db.scalars(select(Message).where(Message.tenant_id==TENANT,Message.conversation_id==identifier).order_by(Message.id.desc()).limit(200)))[::-1]
        return {'conversation':dict(row) if row else {'mode':'ai','note':''},
            'messages':[{'id':str(m.id),'role':m.role,'content':m.content,'created':m.created_at.replace(tzinfo=timezone.utc)} for m in messages]}


@app.post('/conversations')
def register(body:Stored,authorization:str|None=Header(None)):
    authorize(authorization)
    if not body.consent:
        raise HTTPException(400,'Consent required')
    with engine.begin() as connection:
        connection.execute(text('INSERT INTO website_threads (id) VALUES (:id) ON CONFLICT (id) DO NOTHING'),{'id':body.conversation_id})
        connection.execute(text('INSERT INTO website_visitor_messages (id,thread_id,content,language) VALUES (:id,:thread,:content,:language)'),{'id':str(uuid.uuid4()),'thread':body.conversation_id,'content':body.content,'language':body.language})
    return {'conversation':{'status':thread_status(body.conversation_id)}}


@app.patch('/conversations')
def persisted(body:Stored,authorization:str|None=Header(None)):
    authorize(authorization)
    if not body.consent:
        raise HTTPException(400,'Consent required')
    # /chat commits the authentic provider reply; never trust browser-supplied AI text.
    return {'stored':True,'status':thread_status(body.conversation_id)}


@app.post('/chat')
def chat(body:Chat,authorization:str|None=Header(None)):
    authorize(authorization)
    if not body.consent:
        raise HTTPException(400,'Consent required')
    reserve(body)
    try:
        with tenant_session(TENANT) as db:
            if not db.get(Conversation,body.conversation_id):
                db.add(Conversation(id=body.conversation_id,tenant_id=TENANT));db.flush()
            state=db.execute(text("""
                INSERT INTO website_threads (id,site,page,channel,language,consent_at) VALUES (:id,:site,:page,:channel,:language,NOW())
                ON CONFLICT (id) DO UPDATE SET site=COALESCE(website_threads.site,EXCLUDED.site),
                    page=COALESCE(EXCLUDED.page,website_threads.page),channel=COALESCE(website_threads.channel,EXCLUDED.channel),
                    language=COALESCE(EXCLUDED.language,website_threads.language),consent_at=COALESCE(website_threads.consent_at,EXCLUDED.consent_at)
                RETURNING status
            """),{'id':body.conversation_id,'site':body.site,'page':body.page,'channel':body.channel,'language':body.language}).mappings().one()
            automation=channel_admin.automation_settings(db,TENANT)
            mode=state['status']
            if mode!='manual':
                next_mode='manual' if (not automation['autoReply'] or (automation['humanHandoff'] and channel_admin.HANDOFF.search(body.message))) else 'ai'
                if next_mode!=mode:
                    db.execute(text('UPDATE website_threads SET status=:mode,assignee_id=NULL,version=version+1 WHERE id=:id'),
                               {'mode':next_mode,'id':body.conversation_id})
                    mode=next_mode
            channel_admin.record_visit(db,body.conversation_id,body.page,body.title)
            incoming=Message(tenant_id=TENANT,conversation_id=body.conversation_id,role='user',content=body.message)
            db.add(incoming)
            db.flush()
            incoming_id=incoming.id
            db.commit()
            if mode=='manual':
                return {'clientCode':'uvb','reply':'','status':'manual','version':'3.6.0','sources':[]}
            history=list(db.scalars(select(Message).where(Message.tenant_id==TENANT,Message.conversation_id==body.conversation_id).order_by(Message.id.desc()).offset(1).limit(12)))[::-1]
            history=[SimpleNamespace(role='assistant',content='Equipo UVB: '+item.content) if item.role=='operator' else item for item in history]
            manifest=knowledge.snapshot()
            today=datetime.now(ZoneInfo('America/Mexico_City')).date().isoformat()
            search=store.search(db,TENANT,provider.embed([body.message])[0],body.message,64,0.12)
            context=select_page_hits(search,body.language)
            prompt=(f'Today in Mexico City: {today}. Website interface locale (fallback only): {body.language}.\n'
                    'Reply in the language of the latest visitor message, independently of the interface and retrieved sources. '
                    'Honor an explicit request for a different response language. For a language-neutral message, '
                    'keep the language of the visitor’s most recent substantive message in the conversation; '
                    'use the interface locale only if there is no language evidence.\nVisitor message:\n'+body.message)
            answer,model,response_id,duration=generate('BALANCED',prompt,history,context,tenant=TENANT)
            latest=db.execute(text('SELECT status FROM website_threads WHERE id=:id FOR UPDATE'),{'id':body.conversation_id}).mappings().one()
            operator_replied=db.scalar(select(Message.id).where(Message.tenant_id==TENANT,Message.conversation_id==body.conversation_id,Message.role=='operator',Message.id>incoming_id).limit(1))
            if latest['status']!='ai' or operator_replied:
                return {'clientCode':'uvb','reply':'','status':latest['status'],'version':'3.6.0','sources':[]}
            db.add(Message(tenant_id=TENANT,conversation_id=body.conversation_id,role='assistant',content=answer))
            db.add(Audit(tenant_id=TENANT,action='uvb.chat',metadata_json=json.dumps({'model':model,'conversation_id':body.conversation_id,'provider_response_id':response_id,'duration_ms':duration})))
            db.commit()
        # Keep the UI-locale envelope compatible with deployed widgets; reply text follows the message.
        return {'clientCode':'uvb','reply':answer,'language':body.language,'version':'3.6.0','mode':'olivia-v3.6','model':model,'sources':list(dict.fromkeys(hit.source for hit in context if hit.kind=='document')),'knowledge_revision':manifest['revision']}
    finally:
        with lock:
            busy.discard(body.conversation_id)
