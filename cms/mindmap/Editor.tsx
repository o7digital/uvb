import { useEffect, useRef, useState } from "react";
export type Point = { x: number; y: number };
export type Idea = Point & {
  id: string;
  title: string;
  notes: string;
  color: "blue" | "coffee" | "green" | "rose";
  article?: string;
  social?: string;
  newsletter?: string;
};
type Edge = { id: string; from: string; to: string; label: string };
export type MapDoc = {
  id: string;
  revision: number;
  title: string;
  root: string;
  nodes: Idea[];
  edges: Edge[];
  strokes: { id: string; points: Point[] }[];
};
const uid = () => crypto.randomUUID();
function starter(brand: string, topics: string[]): MapDoc {
  const root = uid();
  const nodes: Idea[] = [
    {
      id: root,
      title: brand,
      notes: "",
      color: "blue",
      x: 1100,
      y: 700,
    },
  ];
  topics.forEach((title, i) =>
    nodes.push({
      id: uid(),
      title,
      notes: "",
      color: i === 0 ? "green" : i === 1 ? "coffee" : "rose",
      x: i === 0 ? 650 : 1550,
      y: i === 2 ? 950 : 450,
    }),
  );
  return {
    id: uid(),
    revision: 0,
    title: brand,
    root,
    nodes,
    edges: nodes
      .slice(1)
      .map((n) => ({ id: uid(), from: root, to: n.id, label: "" })),
    strokes: [],
  };
}
export type Transport = <T>(path:string, body?:unknown, method?:string)=>Promise<T>;
export type DraftInput={id:string;kind:'article'|'social'|'newsletter';title:string;body:string;author:string};
export default function MindMap({transport:api,notify,onDraft,onDrafts,brand,topics,authors,onDirty}: {
 transport:Transport;notify:(s:string)=>void;onDraft:(draft:DraftInput)=>Promise<void>;onDrafts:()=>void;
 brand:string;topics:string[];authors:string[];onDirty?:(dirty:boolean)=>void;
}) {
  const [author, setAuthor] = useState(authors[0] || brand),
    [maps, setMaps] = useState<MapDoc[]>([]),
    [doc, setDoc] = useState<MapDoc | null>(null),
    [selected, setSelected] = useState(""),
    [edgeId, setEdgeId] = useState(""),
    [mode, setMode] = useState<"move" | "connect" | "draw">("move"),
    [origin, setOrigin] = useState(""),
    [zoom, setZoom] = useState(0.65),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false),
    [error, setError] = useState(""),
    [drawing, setDrawing] = useState<Point[]>([]);
  const current = useRef(doc),
    pending = useRef(false),
    view = useRef<HTMLDivElement>(null),
    drag = useRef<{ id: string; start: Point; position: Point } | null>(null),
    pencil = useRef<Point[] | null>(null);
  current.current = doc;
  const apply = (next: MapDoc) => {
    current.current = next;
    setDoc(next);
    pending.current = true;
    onDirty?.(true);
    setDirty(true);
  };
  const change = (fn: (m: MapDoc) => MapDoc) => {
    if (current.current) apply(fn(current.current));
  };
  const open = (m: MapDoc) => {
    if (pending.current && !confirm("¿Descartar los cambios sin guardar?"))
      return;
    current.current = m;
    setDoc(m);
    setSelected(m.root);
    setEdgeId("");
    setOrigin("");
    setDrawing([]);
    pending.current = false;
    onDirty?.(false);
    setDirty(false);
    setError("");
  };
  useEffect(() => {
    let alive = true;
    api<{ maps: MapDoc[] }>("maps")
      .then(({ maps }) => {
        if (!alive) return;
        setMaps(maps);
        const first = maps[0] || starter(brand,topics);
        setDoc(first);
        current.current = first;
        setSelected(first.root);
      })
      .catch((e) => setError(e.message));
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!doc || !view.current) return;
    view.current.scrollLeft = 1100 * zoom - view.current.clientWidth / 2;
    view.current.scrollTop = 700 * zoom - 280;
  }, [doc?.id, zoom]);
  useEffect(() => {
    const leave = (e: Event) => {
      if (
        pending.current &&
        !confirm("Hay cambios sin guardar en el mapa. ¿Salir?")
      )
        e.preventDefault();
    };
    const unload = (e: BeforeUnloadEvent) => {
      if (pending.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    const click=(e:MouseEvent)=>{
      const a=(e.target as Element)?.closest?.('a[href]');
      if(!a||a.hasAttribute('download')||a.getAttribute('target')==='_blank'||new URL((a as HTMLAnchorElement).href,location.href).href===location.href||!pending.current)return;
      if(!confirm('¿Salir sin guardar el mapa?')){e.preventDefault();e.stopImmediatePropagation();return;}
      pending.current=false;setDirty(false);onDirty?.(false);
    };
    document.addEventListener('click',click,true);
    window.addEventListener("o7:before-navigation", leave);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("o7:before-navigation", leave);
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click",click,true);
    };
  }, []);
  const persist = async (m: MapDoc) => {
    const saved = await api<MapDoc>("maps", m);
    current.current = saved;
    setDoc(saved);
    setMaps((a) => [saved, ...a.filter((x) => x.id !== saved.id)]);
    pending.current = false;
    onDirty?.(false);
    setDirty(false);
    return saved;
  };
  const perform = async (task: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const node = doc?.nodes.find((n) => n.id === selected),
    edge = doc?.edges.find((e) => e.id === edgeId);
  const patch = (data: Partial<Idea>) =>
    change((m) => ({
      ...m,
      ...(selected === m.root && data.title ? { title: data.title } : {}),
      nodes: m.nodes.map((n) => (n.id === selected ? { ...n, ...data } : n)),
    }));
  const point = (event: React.PointerEvent): Point => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(2400, Math.max(0, (event.clientX - bounds.left) / zoom)),
      y: Math.min(1600, Math.max(0, (event.clientY - bounds.top) / zoom)),
    };
  };
  const convert = async (kind: DraftInput['kind']) => {
    if (!node || !current.current) return;
    let m = current.current;
    const id = node[kind] || uid();
    m = {
      ...m,
      nodes: m.nodes.map((n) => (n.id === node.id ? { ...n, [kind]: id } : n)),
    };
    await persist(m);
    const related=m.edges.filter(e=>e.from===node.id||e.to===node.id).map(e=>m.nodes.find(n=>n.id===(e.from===node.id?e.to:e.from))!).filter(Boolean);
    const body=[node.notes||node.title,...related.map(n=>`${n.title}\n${n.notes}`)].join('\n\n');
    if(body.length>(kind==='article' ? 30000 : 12000))throw new Error('Divide este tema en subtemas; sus notas superan el tamaño de un borrador.');
    await onDraft({id,kind,title:node.title,body,author});

  };
  if (!doc) return <div role="status">{error || "Abriendo mapas…"}</div>;
  return (
    <div className="mindmap-module">
      <div className="module-heading">
        <div>
          <span className="eyebrow">PLANIFICACIÓN EDITORIAL</span>
          <h1>Mapa mental</h1>
          <p>
            Conecta ideas y conviértelas en temas para el sitio y las redes.
          </p>
        </div>
        <button
          className="nd-button primary"
          disabled={busy}
          onClick={() =>
            void perform(async () => {
              await persist(current.current!);
              notify("Mapa guardado para el equipo.");
            })
          }
        >
          Guardar mapa
        </button>
      </div>
      <div className="mindmap-toolbar"><button className="nd-button" onClick={onDrafts}>Borradores editoriales</button>
        <select
          aria-label="Mapa guardado"
          value={maps.some((m) => m.id === doc.id) ? doc.id : ""}
          disabled={busy}
          onChange={(e) => {
            const m = maps.find((m) => m.id === e.target.value);
            if (m) open(m);
          }}
        >
          <option value="" disabled>
            Nuevo mapa
          </option>
          {maps.map((m) => (
            <option key={m.id} value={m.id}>
              {m.title}
            </option>
          ))}
        </select>
        <button
          className="nd-button"
          disabled={busy}
          onClick={() => open(starter(brand,topics))}
        >
          Nuevo mapa
        </button>
        <button
          className="nd-button"
          disabled={busy}
          onClick={() =>
            void perform(async () => {
              const all = await api<{ maps: MapDoc[] }>("maps");
              setMaps(all.maps);
              const latest = all.maps.find((m) => m.id === doc.id);
              if (latest) open(latest);
            })
          }
        >
          Recargar
        </button>
        <button
          className="nd-button"
          disabled={busy}
          onClick={() =>
            void perform(async () => {
              await persist({
                ...doc,
                id: uid(),
                revision: 0,
                title: doc.title.slice(0, 142) + " · copia",
              });
            })
          }
        >
          Guardar copia
        </button>
        <span role="status">
          {busy
            ? "Guardando…"
            : dirty
              ? "Cambios sin guardar"
              : doc.revision
                ? "Guardado para el equipo"
                : "Plantilla inicial · guarda para conservar"}
        </span>
      </div>
      {error && (
        <p className="mindmap-error" role="alert">
          {error}
        </p>
      )}
      <div className="mindmap-workbench" inert={busy}>
        <div className="mindmap-main">
          <div className="mindmap-tools">
            {(
              [
                ["move", "Mover ideas"],
                ["connect", "Conectar"],
                ["draw", "Dibujar"],
              ] as const
            ).map(([value, label]) => (
              <button
                className="nd-button"
                aria-pressed={mode === value}
                key={value}
                onClick={() => {
                  setMode(value);
                  setOrigin("");
                }}
              >
                {label}
              </button>
            ))}
            <button
              className="nd-button"
              disabled={!doc.strokes.length}
              onClick={() =>
                change((m) => ({ ...m, strokes: m.strokes.slice(0, -1) }))
              }
            >
              Deshacer trazo
            </button>
            <label>
              Zoom{" "}
              <select
                aria-label="Zoom del mapa"
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
              >
                {[0.4, 0.5, 0.65, 0.8, 1, 1.25].map((z) => (
                  <option key={z} value={z}>
                    {Math.round(z * 100)}%
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="mindmap-hint">
            {mode === "draw"
              ? "Dibuja sobre el lienzo con el ratón o el dedo."
              : mode === "connect"
                ? origin
                  ? "Selecciona la segunda idea para unirlas."
                  : "Selecciona dos ideas para conectarlas."
                : "Arrastra las ideas. Selecciona una para escribir o crear un subtema. Desplázate por el lienzo para explorar."}
          </p>
          <div className="mindmap-viewport" ref={view}>
            <div style={{ width: 2400 * zoom, height: 1600 * zoom }}>
              <div
                className="mindmap-canvas"
                style={{
                  transform: `scale(${zoom})`,
                  touchAction: mode === "draw" ? "none" : "auto",
                }}
                onPointerDown={(e) => {
                  if (mode !== "draw" || doc.strokes.length >= 100) return;
                  const p = point(e);
                  pencil.current = [p];
                  setDrawing([p]);
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (!pencil.current || pencil.current.length >= 3000) return;
                  pencil.current = [...pencil.current, point(e)];
                  setDrawing(pencil.current);
                }}
                onPointerUp={() => {
                  if (pencil.current && pencil.current.length > 1) {
                    const points = pencil.current;
                    change((m) => ({
                      ...m,
                      strokes: [...m.strokes, { id: uid(), points }],
                    }));
                  }
                  pencil.current = null;
                  setDrawing([]);
                }}
                onPointerCancel={() => {
                  pencil.current = null;
                  setDrawing([]);
                }}
              >
                <svg
                  width="2400"
                  height="1600"
                  className="mindmap-lines"
                  aria-label="Conexiones y dibujos"
                >
                  {doc.edges.map((e) => {
                    const a = doc.nodes.find((n) => n.id === e.from)!,
                      b = doc.nodes.find((n) => n.id === e.to)!;
                    return (
                      <g
                        key={e.id}
                        className={edgeId === e.id ? "selected" : ""}
                        onClick={() => {
                          setEdgeId(e.id);
                          setSelected("");
                        }}
                      >
                        <path
                          d={`M${a.x},${a.y} Q${(a.x + b.x) / 2},${a.y} ${b.x},${b.y}`}
                        />
                        <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 12}>
                          {e.label}
                        </text>
                      </g>
                    );
                  })}
                  {[
                    ...doc.strokes,
                    ...(drawing.length
                      ? [{ id: "drawing", points: drawing }]
                      : []),
                  ].map((s) => (
                    <polyline
                      key={s.id}
                      points={s.points.map((p) => `${p.x},${p.y}`).join(" ")}
                    />
                  ))}
                </svg>
                {doc.nodes.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    aria-label={`Idea: ${n.title}`}
                    className={`mindmap-node ${n.color} ${n.id === selected ? "selected" : ""} ${n.id === doc.root ? "root" : ""} ${n.id === origin ? "origin" : ""}`}
                    style={{
                      left: n.x,
                      top: n.y,
                      pointerEvents: mode === "draw" ? "none" : "auto",
                    }}
                    onClick={() => {
                      setSelected(n.id);
                      setEdgeId("");
                      if (mode === "connect") {
                        if (origin && origin !== n.id) {
                          if (
                            doc.edges.length < 400 &&
                            !doc.edges.some(
                              (e) =>
                                (e.from === origin && e.to === n.id) ||
                                (e.to === origin && e.from === n.id),
                            )
                          )
                            change((m) => ({
                              ...m,
                              edges: [
                                ...m.edges,
                                {
                                  id: uid(),
                                  from: origin,
                                  to: n.id,
                                  label: "",
                                },
                              ],
                            }));
                          setOrigin("");
                        } else setOrigin(n.id);
                      }
                    }}
                    onPointerDown={(e) => {
                      if (mode !== "move") return;
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      drag.current = {
                        id: n.id,
                        start: { x: e.clientX, y: e.clientY },
                        position: { x: n.x, y: n.y },
                      };
                    }}
                    onPointerMove={(e) => {
                      const d = drag.current;
                      if (!d || d.id !== n.id) return;
                      const x = Math.max(
                          130,
                          Math.min(
                            2270,
                            d.position.x + (e.clientX - d.start.x) / zoom,
                          ),
                        ),
                        y = Math.max(
                          60,
                          Math.min(
                            1540,
                            d.position.y + (e.clientY - d.start.y) / zoom,
                          ),
                        );
                      change((m) => ({
                        ...m,
                        nodes: m.nodes.map((v) =>
                          v.id === d.id ? { ...v, x, y } : v,
                        ),
                      }));
                    }}
                    onPointerUp={() => {
                      drag.current = null;
                    }}
                    onPointerCancel={() => {
                      drag.current = null;
                    }}
                  >
                    <small>{n.id === doc.root ? "TEMA CENTRAL" : "IDEA"}</small>
                    <strong>{n.title}</strong>
                    {(n.article || n.social) && (
                      <small>Borrador vinculado</small>
                    )}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        <aside className="mindmap-inspector">
          {node ? (
            <>
              <h2>
                {node.id === doc.root ? "Tema central" : "Idea seleccionada"}
              </h2>
              <label className="nd-field">
                Tema
                <input
                  maxLength={150}
                  value={node.title}
                  onChange={(e) => patch({ title: e.target.value })}
                />
              </label>
              <label className="nd-field">
                Notas y enfoque
                <textarea
                  rows={7}
                  maxLength={12000}
                  value={node.notes}
                  onChange={(e) => patch({ notes: e.target.value })}
                />
              </label>
              <label className="nd-field">
                Color
                <select
                  value={node.color}
                  onChange={(e) =>
                    patch({ color: e.target.value as Idea["color"] })
                  }
                >
                  <option value="blue">Azul</option>
                  <option value="coffee">Café</option>
                  <option value="green">Verde</option>
                  <option value="rose">Rosa</option>
                </select>
              </label>
              <button
                className="nd-button"
                disabled={doc.nodes.length >= 150}
                onClick={() => {
                  const id = uid(),
                    i = doc.edges.filter((e) => e.from === node.id).length,
                    angle = i * 2.4;
                  change((m) => ({
                    ...m,
                    nodes: [
                      ...m.nodes,
                      {
                        id,
                        title: "Nueva idea",
                        notes: "",
                        color: node.color,
                        x: Math.min(
                          2270,
                          Math.max(130, node.x + 360 * Math.cos(angle)),
                        ),
                        y: Math.min(
                          1540,
                          Math.max(60, node.y + 230 * Math.sin(angle)),
                        ),
                      },
                    ],
                    edges: [
                      ...m.edges,
                      { id: uid(), from: node.id, to: id, label: "" },
                    ],
                  }));
                  setSelected(id);
                }}
              >
                + Añadir subtema
              </button>
              <hr />
              <h3>Preparar contenido</h3>
              <label className="nd-field">
                Autoría
                <select
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                >
                  {authors.map(name=><option key={name}>{name}</option>)}
                </select>
              </label>
              <p>
                El tema, sus notas y las ideas conectadas forman el borrador. La
                publicación se revisa en cada editor.
              </p>
              <button
                className="nd-button"
                onClick={() => void perform(() => convert("article"))}
              >
                {node.article
                  ? "Abrir borrador de contenido"
                  : "Crear borrador de contenido"}
              </button>
              <button
                className="nd-button"
                onClick={() => void perform(() => convert("social"))}
              >
                {node.social
                  ? "Abrir / preparar publicación"
                  : "Preparar en Buffer Studio"}
              </button>
              <button className="nd-button" onClick={() => void perform(() => convert("newsletter"))}>
                {node.newsletter ? "Abrir campaña de mailing" : "Preparar campaña de mailing"}
              </button>
              <button
                className="nd-button"
                disabled={node.id === doc.root}
                onClick={() => {
                  if (!confirm("¿Eliminar esta idea y sus conexiones?")) return;
                  change((m) => ({
                    ...m,
                    nodes: m.nodes.filter((n) => n.id !== node.id),
                    edges: m.edges.filter(
                      (e) => e.from !== node.id && e.to !== node.id,
                    ),
                  }));
                  setSelected(doc.root);
                }}
              >
                Eliminar idea
              </button>
            </>
          ) : edge ? (
            <>
              <h2>Conexión</h2>
              <label className="nd-field">
                Relación
                <input
                  value={edge.label}
                  maxLength={100}
                  onChange={(e) =>
                    change((m) => ({
                      ...m,
                      edges: m.edges.map((v) =>
                        v.id === edge.id ? { ...v, label: e.target.value } : v,
                      ),
                    }))
                  }
                />
              </label>
              <button
                className="nd-button"
                onClick={() => {
                  change((m) => ({
                    ...m,
                    edges: m.edges.filter((v) => v.id !== edge.id),
                  }));
                  setEdgeId("");
                }}
              >
                Eliminar conexión
              </button>
            </>
          ) : (
            <p>Selecciona una idea o una conexión.</p>
          )}
          {doc.revision > 0 && (
            <button
              className="nd-button"
              onClick={() => {
                if (
                  confirm(
                    "¿Eliminar este mapa? Los borradores creados se conservan.",
                  )
                )
                  void perform(async () => {
                    await api(
                      "maps/delete",
                      { id: doc.id, revision: doc.revision },
                      "POST",
                    );
                    pending.current = false;
    onDirty?.(false);
                    setDirty(false);
                    setMaps((a) => a.filter((m) => m.id !== doc.id));
                    open(starter(brand,topics));
                  });
              }}
            >
              Eliminar mapa
            </button>
          )}
        </aside>
      </div>
    </div>
  );
}
