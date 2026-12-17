import {useEffect,useRef,useState} from 'react';
import Editor,{type DraftInput,type Transport} from './Editor';
import AccessGate from './AccessGate';
export type WorkspaceOptions={transport:Transport;brand:string;language?:string;manageHref?:string;topics:string[];authors:string[];onDirty?:(dirty:boolean)=>void;onCampaign?:(kind:'social'|'newsletter',id:string)=>void;editorLinks?:{label:string;href:string}[]};
type Draft=DraftInput&{revision:number};
export default function Workspace(options:WorkspaceOptions){
 return <AccessGate transport={options.transport} brand={options.brand} language={options.language} manageHref={options.manageHref}><EditorWorkspace {...options}/></AccessGate>;
}
function EditorWorkspace(options:WorkspaceOptions){
 const [view,setView]=useState<'map'|'drafts'>('map'),[drafts,setDrafts]=useState<Draft[]>([]),[draft,setDraft]=useState<Draft|null>(null),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const dirty=useRef(false);
 const mark=(value:boolean)=>{dirty.current=value;options.onDirty?.(value);};
 const leave=()=>!dirty.current||confirm('¿Descartar los cambios sin guardar?');
 useEffect(()=>{const unload=(e:BeforeUnloadEvent)=>{if(dirty.current){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',unload);return()=>window.removeEventListener('beforeunload',unload);},[]);
 useEffect(()=>{
  if(view!=='drafts')return;
  const click=(e:MouseEvent)=>{const a=(e.target as Element)?.closest?.('a[href]');if(a&&a.getAttribute('target')!=='_blank'&&!a.hasAttribute('download')&&dirty.current){if(!confirm('¿Salir sin guardar el borrador?')){e.preventDefault();e.stopImmediatePropagation();}else mark(false);}};
  document.addEventListener('click',click,true);return()=>document.removeEventListener('click',click,true);
 },[view]);
 const showDrafts=async()=>{if(!leave())return;const result=await options.transport<{drafts:Draft[]}>('drafts');setDrafts(result.drafts);setDraft(null);mark(false);setView('drafts');};
 const prepare=async(input:DraftInput)=>{
  if(input.kind!=='article'&&options.onCampaign){
   const value=await options.transport<{id:string}>('dispatch',input);
   mark(false);
   options.onCampaign(input.kind,value.id);
   return;
  }
  const value=await options.transport<Draft>('drafts/prepare',input);
  setDraft(value);mark(false);setView('drafts');setDrafts((await options.transport<{drafts:Draft[]}>('drafts')).drafts);
 };
 const task=async(fn:()=>Promise<void>)=>{setBusy(true);setError('');try{await fn();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
 const update=(patch:Partial<Draft>)=>{if(draft){setDraft({...draft,...patch});mark(true);}};
 const download=()=>{if(!draft)return;const url=URL.createObjectURL(new Blob([`# ${draft.title}\n\n${draft.body}\n\n${draft.author}`],{type:'text/markdown;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='tema-'+draft.id+'.md';a.click();URL.revokeObjectURL(url);};
 if(view==='map')return <><div inert={busy}><Editor {...options} notify={setNotice} onDraft={prepare} onDrafts={()=>void task(showDrafts)} onDirty={mark}/></div>{notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}</>;
 return <section className="mindmap-drafts"><button onClick={()=>{if(leave()){mark(false);setView('map');}}}>← Mapa mental</button><h1>Borradores editoriales</h1><p>Ideas preparadas para revisar y desarrollar. Guarda el borrador y utiliza el editor de tu canal para publicarlo.</p><div className="mindmap-drafts-list">{drafts.map(row=><button key={row.id} onClick={()=>{if(leave()){setDraft(row);mark(false);}}}>{row.title} · {row.kind==='social'?'Redes':'Contenido'}</button>)}</div>{draft?<fieldset disabled={busy}><label>Título<input aria-label="Título del borrador" maxLength={150} value={draft.title} onChange={e=>update({title:e.target.value})}/></label><label>Autoría<input aria-label="Autoría del borrador" maxLength={150} value={draft.author} onChange={e=>update({author:e.target.value})}/></label><label>Contenido<textarea aria-label="Contenido del borrador" maxLength={30000} value={draft.body} onChange={e=>update({body:e.target.value})}/></label><button onClick={()=>void task(async()=>{const saved=await options.transport<Draft>('drafts',draft);setDraft(saved);setDrafts((await options.transport<{drafts:Draft[]}>('drafts')).drafts);mark(false);setNotice('Borrador guardado para el equipo.');})}>Guardar borrador</button><button onClick={()=>void task(async()=>{await navigator.clipboard.writeText(`${draft.title}\n\n${draft.body}`);setNotice('Texto copiado. Abre tu editor y pega el contenido.');})}>Copiar texto</button><button onClick={download}>Descargar Markdown</button><button onClick={()=>{if(confirm('¿Eliminar este borrador?'))void task(async()=>{await options.transport('drafts/delete',{id:draft.id,revision:draft.revision});setDraft(null);mark(false);setDrafts((await options.transport<{drafts:Draft[]}>('drafts')).drafts);});}}>Eliminar borrador</button></fieldset>:<p>Selecciona un borrador o prepara una idea desde el mapa.</p>}<nav>{options.editorLinks?.map(link=><a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer">{link.label} ↗ </a>)}</nav>{notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}</section>;
}
