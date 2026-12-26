'use strict';
/* Málaga en familia · app del viaje
   - El plan, los restaurantes y las reservas salen de data/viaje.json (solo lo cambia Gerardo).
   - Votos, tareas y gastos se guardan en Supabase, protegidos por la clave familiar. */

const CFG = window.MALAGA_CONFIG || {};
const BACKEND = !!(CFG.supabaseUrl && CFG.supabaseKey);

const store = {
  get(k){ try{ return JSON.parse(localStorage.getItem('malaga.' + k)); }catch{ return null; } },
  set(k, v){ try{ localStorage.setItem('malaga.' + k, JSON.stringify(v)); }catch{} },
  del(k){ try{ localStorage.removeItem('malaga.' + k); }catch{} }
};

const S = {
  viaje: null,
  view: 'plan',
  dia: null,
  clave: store.get('clave'),
  admin: store.get('admin'),   // clave de organizador (solo en el móvil de quien la activa)
  yo: store.get('yo'),
  datos: null,
  error: null,
  busy: false,
  draftTarea: { titulo: '', dia: '' },
  draftGasto: null,
  confirmar: null,
  installPrompt: null,
  privado: store.get('privado'),   // dirección de la casa; se guarda para verla sin conexión
  docs: null,
  docsCargando: false,
  docTitulo: '',
  fotos: null,          // lista cargada (miniaturas), de la más reciente a la más antigua
  fotosResumen: null,   // { total, bytes }
  fotosHayMas: false,
  fotosCargando: false,
  fotosError: false,
  fotoDia: null,        // día elegido para las fotos que se suben
  fotoPie: '',
  subiendo: null        // { hecho, total, fallos }
};

/* ── Utilidades ─────────────────────────────────────────────────────────── */
function h(tag, attrs, ...kids){
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)){
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)){
    if (c == null || c === false || c === '') continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}
const ICONS = {
  plan: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  reservas: '<svg viewBox="0 0 24 24"><path d="M9 11.5l2 2 4-4.5"/><rect x="4" y="4" width="16" height="16" rx="3"/></svg>',
  comer: '<svg viewBox="0 0 24 24"><path d="M7 3v8a2 2 0 0 0 2 2v8M11 3v8M7 7h4M16.5 3c-1.7 0-2.5 2.5-2.5 5.5S15 13 16.5 13V21"/></svg>',
  tareas: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><path d="M3.5 6l1.2 1.2L6.8 5M3.5 12l1.2 1.2 2.1-2.2M3.5 18l1.2 1.2 2.1-2.2"/></svg>',
  gastos: '<svg viewBox="0 0 24 24"><path d="M17 6.5A6.5 6.5 0 1 0 17 17.5"/><path d="M4.5 10.5h9M4.5 13.5h9"/></svg>',
  fotos: '<svg viewBox="0 0 24 24"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.4-2h5.8l1.4 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.4"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.1"/></svg>'
};
function icon(name){ const s = document.createElement('span'); s.innerHTML = ICONS[name]; return s.firstChild; }

const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const fmt = cents => eur.format(cents / 100);
const mapa = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
const telHref = t => 'tel:+34' + t.replace(/\D/g, '');

function toast(msg){
  const t = document.getElementById('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, 2600);
}

function hoyISO(){
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/* ── Conexión con la base de datos ──────────────────────────────────────── */
async function rpc(fn, args){
  const url = CFG.supabaseUrl.replace(/\/+$/, '').replace(/\/rest\/v1$/, '') + '/rest/v1/rpc/' + fn;
  const headers = { apikey: CFG.supabaseKey, 'Content-Type': 'application/json' };
  if (/^eyJ/.test(CFG.supabaseKey)) headers.Authorization = 'Bearer ' + CFG.supabaseKey;
  const r = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(args)
  });
  const txt = await r.text();
  let body = null; try{ body = txt ? JSON.parse(txt) : null; }catch{}
  if (!r.ok){
    const msg = (body && (body.message || body.hint)) || ('Error ' + r.status);
    const e = new Error(msg); e.clave = /clave_incorrecta/.test(msg); throw e;
  }
  return body;
}

async function sync(opts = {}){
  if (!BACKEND || !S.clave) return;
  try{
    S.datos = await rpc('estado', { p_clave: S.clave });
    S.error = null;
    try{ S.privado = await rpc('info_privada', { p_clave: S.clave }); store.set('privado', S.privado); }catch(e){ if (e.clave) throw e; }
    if (S.yo && !S.datos.personas.some(p => p.id === S.yo.id)){ S.yo = null; store.del('yo'); }
  }catch(e){
    if (e.clave){
      S.clave = null; S.datos = null; S.privado = null; store.del('clave'); store.del('privado');
      toast('La clave familiar ha cambiado. Vuelve a entrar.');
    } else {
      S.error = 'Sin conexión con la base de datos. Lo compartido puede no estar al día.';
    }
  }
  if (S.view === 'reservas' && S.docs !== null) cargarDocs();   // por si alguien ha subido algo desde otro móvil
  if (opts.quiet && editing()) return;   // no pisar lo que alguien está escribiendo
  render();
}
function editing(){
  const a = document.activeElement;
  return a && a.closest && a.closest('#main, #sheet') && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName);
}

async function act(fn, args, okMsg){
  if (S.busy) return false;
  S.busy = true; render();
  try{
    await rpc(fn, Object.assign({ p_clave: S.clave }, args));
    if (okMsg) toast(okMsg);
    S.busy = false;
    await sync();
    return true;
  }catch(e){
    S.busy = false;
    if (e.clave){ S.clave = null; S.datos = null; store.del('clave'); toast('La clave familiar ha cambiado. Vuelve a entrar.'); }
    else toast('No se ha podido guardar. Revisa la conexión y prueba otra vez.');
    render();
    return false;
  }
}

const personas = () => (S.datos && S.datos.personas) || [];
const nombre = id => (personas().find(p => p.id === id) || {}).nombre || 'Alguien';

/* ── Cabecera ───────────────────────────────────────────────────────────── */
function renderHeader(){
  document.getElementById('countdown').textContent = '28 dic 2026 – 2 ene 2027 · Pedregalejo';
  const who = document.getElementById('who');
  who.replaceChildren();
  if (!BACKEND) return;
  if (S.clave && S.yo){
    who.append(h('button', { class: 'who-btn', type: 'button', onclick: () => abrirEntrada(2), 'aria-label': 'Cambiar de persona' },
      h('span', { class: 'av', 'aria-hidden': 'true' }, S.yo.nombre.trim().charAt(0).toUpperCase()),
      h('span', { class: 'n' }, S.yo.nombre)));
  } else {
    who.append(h('button', { class: 'who-btn out', type: 'button', onclick: () => abrirEntrada(S.clave ? 2 : 1) }, 'Entrar'));
  }
}

/* ── Cuenta atrás ───────────────────────────────────────────────────────── */
const SALIDA = new Date('2026-12-28T00:00:00+01:00');
const FIN = new Date('2027-01-03T00:00:00+01:00');
function cuentaAtras(){
  const box = document.getElementById('cd');
  const ahora = new Date();
  if (ahora >= FIN){ box.hidden = true; return; }
  if (ahora >= SALIDA){
    const n = Math.floor((ahora - SALIDA) / 864e5) + 1;
    if (box.dataset.modo !== 'live' + n){
      box.dataset.modo = 'live' + n;
      box.replaceChildren(h('div', { class: 'cd-box live' },
        h('div', null, h('div', { class: 'cd-label' }, 'Ya estamos en Málaga'), h('div', { class: 'cd-sub' }, 'Día ' + n + ' de 6 del viaje'))));
    }
    return;
  }
  let t = Math.floor((SALIDA - ahora) / 1000);
  const d = Math.floor(t / 86400); t -= d * 86400;
  const hh = Math.floor(t / 3600); t -= hh * 3600;
  const mm = Math.floor(t / 60); const ss = t - mm * 60;
  if (box.dataset.modo !== 'cuenta'){
    box.dataset.modo = 'cuenta';
    const u = (id, label, cls) => h('div', { class: 'cd-u' + (cls ? ' ' + cls : '') }, h('b', { id }), h('span', null, label));
    box.replaceChildren(h('div', { class: 'cd-box', role: 'timer', 'aria-label': 'Cuenta atrás hasta el viaje' },
      h('div', null, h('div', { class: 'cd-label' }, 'Cuenta atrás'), h('div', { class: 'cd-sub' }, 'Hasta el lunes 28 de diciembre')),
      h('div', { class: 'cd-units' }, u('cd-d', d === 1 ? 'día' : 'días', 'cd-days'), u('cd-h', 'horas'), u('cd-m', 'min'), u('cd-s', 'seg'))));
  }
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set('cd-d', d); set('cd-h', String(hh).padStart(2, '0')); set('cd-m', String(mm).padStart(2, '0')); set('cd-s', String(ss).padStart(2, '0'));
}

function renderBanner(){
  const b = document.getElementById('banner');
  b.replaceChildren();
  b.hidden = !S.error;
  if (S.error) b.append(h('div', { class: 'banner' }, S.error));
}

/* ── Barra de pestañas ──────────────────────────────────────────────────── */
const TABS = [
  ['plan', 'Plan'], ['reservas', 'Reservas'], ['comer', 'Comer'],
  ['fotos', 'Fotos'], ['tareas', 'Tareas'], ['gastos', 'Gastos'], ['info', 'Info']
];
function renderTabs(){
  const nav = document.getElementById('tabbar');
  const pend = S.datos ? S.datos.tareas.filter(t => !t.hecha).length : 0;
  nav.replaceChildren(h('div', { class: 'tabbar-in' }, TABS.map(([id, label]) =>
    h('a', { class: 'tab', href: '#' + (id === 'plan' ? (S.dia || 'plan') : id), 'aria-current': S.view === id ? 'page' : null },
      icon(id), label,
      id === 'tareas' && pend ? h('span', { class: 'dot', 'aria-label': pend + ' pendientes' }, pend) : null))));
}

/* ── Votos ──────────────────────────────────────────────────────────────── */
function votos(item){
  if (!BACKEND) return null;
  const vs = (S.datos ? S.datos.votos : []).filter(v => v.item === item);
  const si = vs.filter(v => v.valor === 1), no = vs.filter(v => v.valor === -1);
  const mio = S.yo ? ((vs.find(v => v.persona === S.yo.id) || {}).valor || 0) : 0;
  const pulsar = val => {
    if (!S.clave || !S.yo){ abrirEntrada(S.clave ? 2 : 1); return; }
    act('votar', { p_item: item, p_persona: S.yo.id, p_valor: mio === val ? 0 : val });
  };
  const btn = (val, label, list) => h('button', {
    class: 'vote', type: 'button', 'data-v': String(val), 'aria-pressed': String(mio === val),
    disabled: S.busy || null, onclick: () => pulsar(val)
  }, label, h('b', null, S.datos ? list.length : '·'));
  const out = [h('div', { class: 'votes' }, btn(1, 'Me apetece', si), btn(-1, 'Mejor otra cosa', no))];
  const partes = [];
  if (si.length) partes.push('Les apetece: ' + si.map(v => nombre(v.persona)).join(', '));
  if (no.length) partes.push('Prefieren otra cosa: ' + no.map(v => nombre(v.persona)).join(', '));
  if (partes.length) out.push(h('p', { class: 'who-voted' }, partes.join(' · ')));
  return out;
}

/* ── Vista: plan ─────────────────────────────────────────────────────────── */
function chipEls(chips){
  return chips && chips.length ? h('div', { class: 'chips' }, chips.map(c => h('span', { class: 'chip ' + c.k }, c.t))) : null;
}
function viewPlan(){
  const v = S.viaje;
  const hoy = hoyISO();
  const fechaDe = d => {
    const mes = d.mo === 'dic' ? '12' : '01', anio = d.mo === 'dic' ? '2026' : '2027';
    return anio + '-' + mes + '-' + String(d.dn).padStart(2, '0');
  };
  const dia = v.dias.find(d => d.id === S.dia) || v.dias[0];
  const sel = h('nav', { class: 'days', 'aria-label': 'Días del viaje' }, v.dias.map(d =>
    h('a', { class: 'day' + (d.nye ? ' nye' : ''), href: '#' + d.id, 'aria-current': d.id === dia.id ? 'true' : 'false' },
      fechaDe(d) === hoy ? h('span', { class: 'today' }, 'Hoy') : null,
      h('span', { class: 'wd' }, d.wd), h('span', { class: 'dn' }, d.dn), h('span', { class: 'mo' }, d.mo))));
  const votable = s => !!(s.map || (s.meal && s.price));
  const tl = h('ol', { class: 'tl' }, dia.stops.map(s => h('li', { class: 'stop' + (s.meal ? ' meal' : '') },
    h('div', { class: 'time' }, s.t),
    h('div', { class: 'body' },
      h('h3', null, s.h),
      s.p ? h('p', null, s.p) : null,
      s.price ? h('p', { class: 'price' }, s.price) : null,
      chipEls(s.chips),
      (s.map || s.tel) ? h('div', { class: 'links' },
        s.map ? h('a', { href: mapa(s.map), target: '_blank', rel: 'noopener' }, 'Ver en el mapa') : null,
        s.tel ? h('a', { href: telHref(s.tel) }, 'Llamar ', h('span', { class: 'tel' }, s.tel)) : null) : null,
      votable(s) ? votos(s.id) : null))));
  return h('section', null, sel,
    h('h2', null, dia.title),
    h('p', { class: 'theme' }, dia.theme),
    dia.alert ? h('p', { class: 'alert' }, h('b', null, 'Atención. '), dia.alert) : null,
    tl,
    dia.nye ? bloqueNochevieja() : null);
}

function bloqueNochevieja(){
  const n = S.viaje.nochevieja;
  return h('div', { class: 'nye-block', id: 'nochevieja' },
    h('h2', null, 'Cena de Nochevieja en casa'),
    h('p', { class: 'theme' }, n.intro),
    h('div', { class: 'sub-h' }, 'Menú'),
    h('dl', { class: 'menu' }, n.menu.map(m => h('div', null, h('dt', null, m.n), h('dd', null, m.t)))),
    h('div', { class: 'sub-h', id: 'compra' }, 'Lista de la compra'),
    S.datos ? h('p', { class: 'small' }, 'Marcad lo que ya esté: lo ve toda la familia. En ', h('a', { href: '#tareas' }, 'Tareas'), ' podéis apuntaros a cada cosa.')
      : h('p', { class: 'small' }, 'Con la clave familiar podéis ir marcando lo que ya está. ', BACKEND ? h('button', { class: 'btn link', type: 'button', onclick: () => abrirEntrada(S.clave ? 2 : 1) }, 'Entrar') : null),
    n.compra.map(g => h('div', { class: 'compra' }, h('h3', null, g.titulo), g.nota ? h('p', { class: 'small' }, g.nota) : null,
      g.mapa || g.tel ? h('div', { class: 'links' },
        g.mapa ? h('a', { href: mapa(g.mapa), target: '_blank', rel: 'noopener' }, 'Ver en el mapa') : null,
        g.tel ? h('a', { href: telHref(g.tel) }, 'Llamar ', h('span', { class: 'tel' }, g.tel)) : null) : null,
      h('ul', null, g.items.map(x => itemCompra(x, g.dia))))),
    h('details', { class: 'planb' }, h('summary', null, 'Plan B: chef, catering u hotel'),
    h('p', { class: 'small' }, n.opcionesIntro),
    n.opciones.map(o => h('div', { class: 'option' + (o.recomendada ? ' rec' : '') },
      o.recomendada ? h('div', { class: 'tag' }, 'Recomendada') : null,
      h('div', { class: 'nrow' }, h('h3', null, o.nombre), h('span', { class: 'pr' }, o.precio)),
      h('p', null, o.desc),
      o.contactos ? h('div', { class: 'links' }, o.contactos.map(c =>
        h('a', { href: telHref(c.tel) }, c.n + ' ', h('span', { class: 'tel' }, c.tel)))) : null,
      votos(o.id))),
    h('p', { class: 'small', style: 'margin-top:12px' }, n.descartadas)));
}
// Cada artículo es una tarea con el mismo título: marcarlo aquí o en Tareas es lo mismo.
function itemCompra(titulo, dia){
  const t = S.datos && S.datos.tareas.find(t => t.titulo === titulo && (t.dia || '') === dia);
  if (!t) return h('li', { class: 'fijo' }, titulo);
  return h('li', { class: t.hecha ? 'done' : null }, h('label', null,
    h('input', { type: 'checkbox', checked: t.hecha, disabled: S.busy || null,
      onchange: e => act('actualizar_tarea', { p_id: t.id, p_hecha: e.target.checked, p_responsable: t.responsable }, e.target.checked ? 'Hecho' : null) }),
    h('span', null, titulo, t.responsable ? h('small', null, ' · ' + nombre(t.responsable)) : null)));
}

/* ── Documentos privados (resguardos y entradas) ───────────────────────── */
const TIPOS_DOC = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic' };
async function cargarDocs(){
  if (!BACKEND || !S.clave || S.docsCargando) return;
  S.docsCargando = true;
  try{ S.docs = await rpc('listar_documentos', { p_clave: S.clave }); S.docsFallo = false; }
  catch(e){ S.docs = S.docs || []; S.docsFallo = true; if (/listar_documentos/.test(e.message)) S.docsError = true; }
  S.docsCargando = false;
  if (S.view === 'reservas' && !editing()) render();
}
function leerArchivo(file){
  return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = ko; r.readAsDataURL(file); });
}
async function subirDoc(file){
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const tipo = Object.values(TIPOS_DOC).includes(file.type) ? file.type : TIPOS_DOC[ext];
  if (!tipo){ toast('Solo se pueden subir PDF o fotos (JPG, PNG, HEIC).'); return; }
  if (file.size > 8 * 1024 * 1024){ toast('El archivo pasa de 8 MB. Prueba con uno más pequeño.'); return; }
  const titulo = (S.docTitulo || '').trim() || file.name.replace(/\.[^.]+$/, '');
  S.busy = true; render();
  try{
    const datos = await leerArchivo(file);
    await rpc('subir_documento', { p_clave: S.clave, p_titulo: titulo.slice(0, 80), p_tipo: tipo, p_datos: datos, p_tamano: file.size });
    S.docTitulo = ''; toast('Documento subido');
  }catch{ toast('No se ha podido subir. Revisa la conexión y prueba otra vez.'); }
  S.busy = false;
  await cargarDocs(); render();
}
async function abrirDoc(d){
  const sheet = document.getElementById('sheet');
  const box = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'doc-t' },
    h('h2', { id: 'doc-t' }, d.titulo), h('p', { class: 'lead' }, 'Cargando…'));
  sheet.replaceChildren(box); sheet.hidden = false;
  try{
    const r = await rpc('ver_documento', { p_clave: S.clave, p_id: d.id });
    const bin = atob(r.datos); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new Blob([bytes], { type: r.tipo });
    const url = URL.createObjectURL(blob);
    const ext = r.tipo === 'application/pdf' ? '.pdf' : r.tipo === 'image/png' ? '.png' : '.jpg';
    const nombreArchivo = d.titulo.replace(/[^\w\-áéíóúñÁÉÍÓÚÑ ]+/g, '').trim() + ext;
    box.replaceChildren(
      h('h2', { id: 'doc-t' }, d.titulo),
      r.tipo.startsWith('image/') && r.tipo !== 'image/heic'
        ? h('img', { src: url, alt: d.titulo, style: 'display:block;max-width:100%;border-radius:10px;border:1px solid var(--line);margin:8px 0' })
        : h('p', { class: 'lead' }, 'Pulsa «Abrir» para verlo. En la puerta pueden escanear el código desde la pantalla del móvil.'),
      h('div', { class: 'actions' },
        h('a', { class: 'btn ghost', href: url, download: nombreArchivo, style: 'text-decoration:none' }, 'Guardar'),
        h('a', { class: 'btn sea', href: url, target: '_blank', rel: 'noopener', style: 'text-decoration:none' }, 'Abrir'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => { URL.revokeObjectURL(url); cerrarHoja(); } }, 'Cerrar')));
  }catch{
    box.replaceChildren(h('h2', { id: 'doc-t' }, d.titulo), h('p', { class: 'err' }, 'No se ha podido abrir el documento. Revisa la conexión.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: cerrarHoja }, 'Cerrar')));
  }
}
function bloqueDocs(){
  if (!BACKEND) return null;
  const sec = [h('div', { class: 'sub-h' }, 'Resguardos y entradas · privado')];
  if (!S.clave){
    sec.push(h('div', { class: 'notice' }, h('h3', null, 'Protegidos con la clave familiar'),
      h('p', { style: 'margin:4px 0 12px' }, 'Los PDF de entradas y reservas solo se ven al entrar con la clave.'),
      h('button', { class: 'btn sea', type: 'button', onclick: () => abrirEntrada(1) }, 'Entrar')));
    return sec;
  }
  if (S.docs === null){ cargarDocs(); sec.push(h('p', { class: 'small' }, 'Cargando documentos…')); return sec; }
  if (S.docsError){ sec.push(h('div', { class: 'notice' }, 'Falta activar los documentos en la base de datos. Gerardo tiene que ejecutar el archivo documentos.sql en Supabase.')); return sec; }
  const kb = n => n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  if (S.docs.length){
    sec.push(h('ul', { class: 'glist' }, S.docs.map(d => h('li', { class: 'gitem' },
      h('span', { class: 'c' }, d.titulo),
      h('span', { class: 's' }, (d.tipo === 'application/pdf' ? 'PDF' : 'Foto') + ' · ' + kb(d.tamano)),
      h('span', { class: 'a' },
        h('button', { class: 'btn sea', type: 'button', style: 'padding:6px 12px', onclick: () => abrirDoc(d) }, 'Abrir'),
        botonBorrar('d' + d.id, async () => { S.busy = true; render(); try{ await rpc('borrar_documento', { p_clave: S.clave, p_id: d.id }); toast('Documento borrado'); }catch{ toast('No se ha podido borrar.'); } S.busy = false; await cargarDocs(); render(); }))))));
  } else if (S.docsFallo) sec.push(h('p', { class: 'small' }, 'No se han podido cargar los documentos. Revisa la conexión. ',
      h('button', { class: 'btn link', type: 'button', onclick: () => { S.docs = null; render(); } }, 'Reintentar')));
  else sec.push(h('p', { class: 'small' }, 'Todavía no hay documentos. Sube aquí los PDF de las entradas y las confirmaciones de reserva.'));
  const file = h('input', { type: 'file', id: 'doc-file', accept: 'application/pdf,image/*', style: 'display:none', onchange: e => { const f = e.target.files[0]; if (f) subirDoc(f); e.target.value = ''; } });
  sec.push(h('div', { class: 'panel form', style: 'margin-top:10px' },
    h('div', { class: 'row' },
      h('label', { class: 'f', for: 'doc-titulo' }, 'Nombre del documento', h('input', { type: 'text', id: 'doc-titulo', maxlength: '80', placeholder: 'Por ejemplo: Entradas Alcazaba 29 dic', value: S.docTitulo, oninput: e => { S.docTitulo = e.target.value; } }))),
    h('div', null, file, h('button', { class: 'btn sea', type: 'button', disabled: S.busy || null, onclick: () => file.click() }, S.busy ? 'Subiendo…' : 'Subir PDF o foto'))));
  return sec;
}

/* ── Vista: reservas ────────────────────────────────────────────────────── */
const ESTADO = { confirmada: 'Confirmada', pendiente: 'Pendiente', porhacer: 'Por hacer' };
function viewReservas(){
  const v = S.viaje;
  const todas = v.reservas.concat(v.entradas);
  const cuenta = k => todas.filter(r => r.estado === k).length;
  const item = r => h('div', { class: 'ritem' },
    h('div', { class: 'when' }, h('b', null, r.dia), r.hora || ''),
    h('div', { style: 'min-width:0' },
      h('div', { class: 'top-row' }, h('h3', null, r.que), h('span', { class: 'pill ' + r.estado }, ESTADO[r.estado])),
      r.detalle ? h('p', null, r.detalle) : null,
      (r.tel || r.url) ? h('div', { class: 'links' },
        r.tel ? h('a', { href: telHref(r.tel) }, 'Llamar ', h('span', { class: 'tel' }, r.tel)) : null,
        r.url ? h('a', { href: r.url, target: '_blank', rel: 'noopener' }, 'Web de entradas') : null,
        /^Cena de Nochevieja/.test(r.que) ? h('a', { href: '#nochevieja' }, 'Ver menú y compra') : null) : null));
  return h('section', null,
    h('h2', null, 'Reservas y entradas'),
    h('p', { class: 'lead' }, 'Qué está cerrado y qué falta. Lo actualiza Gerardo.'),
    h('div', { class: 'status-sum' }, ['confirmada', 'pendiente', 'porhacer'].map(k =>
      h('span', { class: 'pill ' + k }, cuenta(k) + ' ' + ESTADO[k].toLowerCase()))),
    bloqueDocs(),
    h('div', { class: 'sub-h' }, 'Comidas y cenas'),
    h('div', { class: 'rlist' }, v.reservas.map(item)),
    h('div', { class: 'sub-h' }, 'Entradas'),
    h('div', { class: 'rlist' }, v.entradas.map(item)));
}

/* ── Vista: comer ───────────────────────────────────────────────────────── */
function viewComer(){
  return h('section', null,
    h('h2', null, 'Dónde comer'),
    h('p', { class: 'lead' }, 'Somos grupo grande: reservad siempre y pedid mesa larga. Precios orientativos por adulto, sin bebida. Votad los que os apetezcan.'),
    h('div', { class: 'tip' }, h('b', null, 'Truco de guía: '), 'en diciembre la sardina no está en temporada, así que en el espeto pedid dorada o gambón. Y probad boquerones al limón, conchas finas, coquinas y la ensaladilla malagueña.'),
    S.viaje.comer.map(g => h('div', { class: 'group' }, h('h3', null, g.grupo),
      h('div', { class: 'cards' }, g.sitios.map(r => h('div', { class: 'card' },
        h('div', { class: 'zone' }, r.zona),
        h('div', { class: 'nrow' }, h('h3', null, r.nombre), h('span', { class: 'pr' }, r.precio)),
        h('p', null, r.desc),
        h('div', { class: 'links' },
          h('a', { href: mapa(r.mapa), target: '_blank', rel: 'noopener' }, 'Ver en el mapa'),
          r.tel ? h('a', { href: telHref(r.tel) }, 'Llamar ', h('span', { class: 'tel' }, r.tel)) : null),
        votos(r.id)))))));
}

/* ── Acceso ─────────────────────────────────────────────────────────────── */
function avisoSinBackend(){
  return h('div', { class: 'notice' }, h('h3', null, 'Muy pronto'),
    'Esta parte se activa cuando conectemos la base de datos compartida. El plan, las reservas y los sitios ya funcionan.');
}
function avisoEntrar(que){
  return h('div', { class: 'notice' }, h('h3', null, 'Entra con la clave familiar'),
    h('p', { style: 'margin:4px 0 12px' }, 'Para ver y apuntar ' + que + ' necesitas la clave que ha repartido Gerardo.'),
    h('button', { class: 'btn sea', type: 'button', onclick: () => abrirEntrada(S.clave ? 2 : 1) }, 'Entrar'));
}

function cerrarHoja(){ const s = document.getElementById('sheet'); s.hidden = true; s.replaceChildren(); }
function abrirEntrada(paso){
  const sheet = document.getElementById('sheet');
  const pintar = (paso, err) => {
    const box = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sh-t' });
    if (paso === 1){
      const inp = h('input', { type: 'password', id: 'clave', autocomplete: 'current-password', placeholder: 'Clave familiar' });
      const f = h('form', { class: 'form', onsubmit: async e => {
        e.preventDefault();
        const val = inp.value.trim(); if (!val) return;
        btn.disabled = true;
        let ok = false;
        try{ ok = await rpc('comprobar_clave', { p_clave: val }); }
        catch{ pintar(1, 'No hay conexión. Prueba otra vez en un momento.'); return; }
        if (!ok){ pintar(1, 'Esa clave no es correcta.'); return; }
        S.clave = val; store.set('clave', val);
        await sync();
        pintar(2);
      } });
      const btn = h('button', { class: 'btn sea', type: 'submit' }, 'Continuar');
      f.append(h('label', { class: 'f', for: 'clave' }, 'Clave familiar', inp), err ? h('p', { class: 'err' }, err) : null,
        h('div', { class: 'actions' }, h('button', { class: 'btn ghost', type: 'button', onclick: cerrarHoja }, 'Cancelar'), btn));
      box.append(h('h2', { id: 'sh-t' }, 'Entrar'),
        h('p', { class: 'lead' }, 'Con la clave familiar podrás votar planes, repartir tareas y apuntar gastos.'), f);
      sheet.replaceChildren(box); sheet.hidden = false; setTimeout(() => inp.focus(), 50);
      return;
    }
    // Paso 2: quién eres
    const nuevo = h('input', { type: 'text', id: 'nuevo-nombre', maxlength: '40', placeholder: 'Por ejemplo: Gerardo y Ana', autocomplete: 'name' });
    const elegir = p => { S.yo = { id: p.id, nombre: p.nombre }; store.set('yo', S.yo); cerrarHoja(); render(); toast('Hola, ' + p.nombre); };
    const f = h('form', { class: 'form', onsubmit: async e => {
      e.preventDefault();
      const n = nuevo.value.trim(); if (!n) return;
      add.disabled = true;
      try{
        const id = await rpc('alta_persona', { p_clave: S.clave, p_nombre: n });
        await sync(); elegir({ id, nombre: n });
      }catch{ pintar(2, 'No se ha podido guardar. Prueba otra vez.'); }
    } });
    const add = h('button', { class: 'btn sea', type: 'submit' }, 'Añadir');
    f.append(h('label', { class: 'f', for: 'nuevo-nombre' }, 'No estoy en la lista', h('div', { class: 'row' }, nuevo, add)),
      h('p', { class: 'small', style: 'margin:0' }, 'Si pagáis en pareja, apuntaos juntos: así los gastos se reparten por pareja.'),
      err ? h('p', { class: 'err' }, err) : null);
    box.append(h('h2', { id: 'sh-t' }, '¿Quién eres?'),
      personas().length ? h('div', { class: 'people' }, personas().map(p =>
        h('button', { type: 'button', 'aria-pressed': String(!!(S.yo && S.yo.id === p.id)), onclick: () => elegir(p) }, p.nombre))) : null,
      f,
      h('div', { class: 'actions' },
        h('button', { class: 'btn link', type: 'button', onclick: () => {
          S.clave = null; S.yo = null; S.admin = null; S.datos = null; S.privado = null; store.del('privado'); S.docs = null; S.fotos = null; S.fotosResumen = null; store.del('clave'); store.del('yo'); store.del('admin'); cerrarHoja(); render();
        } }, 'Salir de este móvil'),
        h('button', { class: 'btn ghost', type: 'button', onclick: cerrarHoja }, 'Cerrar')));
    sheet.replaceChildren(box); sheet.hidden = false;
  };
  if (!BACKEND) return;
  pintar(paso === 2 && S.clave ? 2 : 1);
}

/* ── Vista: fotos ───────────────────────────────────────────────────────── */
// Las fotos se reducen en el móvil antes de subirlas (lado mayor 1600 px) para que quepan muchas.
const FOTO_MAX = 1600, FOTO_Q = 0.82, MINI_MAX = 360, MINI_Q = 0.7;
const diaLabel = id => { const d = S.viaje.dias.find(x => x.id === id); return d ? d.wd + ' ' + d.dn + ' ' + d.mo : 'Otros días'; };
const mb = n => (n / 1048576).toFixed(n > 104857600 ? 0 : 1).replace('.', ',') + ' MB';

async function cargarFotos(mas){
  if (!BACKEND || !S.clave || S.fotosCargando) return;
  S.fotosCargando = true;
  try{
    const antes = mas && S.fotos && S.fotos.length ? S.fotos[S.fotos.length - 1].creado : null;
    const [lote, resumen] = await Promise.all([
      rpc('listar_fotos', { p_clave: S.clave, p_antes: antes, p_limite: 60 }),
      rpc('resumen_fotos', { p_clave: S.clave })
    ]);
    S.fotos = mas && S.fotos ? S.fotos.concat(lote) : lote;
    S.fotosHayMas = lote.length === 60;
    S.fotosResumen = resumen; S.fotosError = false;
  }catch(e){
    S.fotos = S.fotos || [];
    if (/listar_fotos|resumen_fotos|does not exist/.test(e.message)) S.fotosError = true;
    else toast('No se han podido cargar las fotos. Revisa la conexión.');
  }
  S.fotosCargando = false;
  if (S.view === 'fotos' && !editing()) render();
}

function cargarImagen(file){
  return new Promise((ok, ko) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); ok(img); };
    img.onerror = () => { URL.revokeObjectURL(url); ko(new Error('formato')); };
    img.src = url;
  });
}
function aJpeg(img, max, q){
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k)), hgt = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas'); c.width = w; c.height = hgt;
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, hgt); ctx.drawImage(img, 0, 0, w, hgt);
  return new Promise((ok, ko) => c.toBlob(b => b ? ok({ blob: b, w, h: hgt }) : ko(new Error('canvas')), 'image/jpeg', q));
}
function blobB64(blob){
  return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = ko; r.readAsDataURL(blob); });
}
function diaFotoPorDefecto(){
  if (S.fotoDia !== null) return S.fotoDia;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(hoyISO());
  const id = 'dia-' + Number(m[3]);
  const enViaje = (m[1] === '2026' && m[2] === '12') || (m[1] === '2027' && m[2] === '01');
  return enViaje && S.viaje.dias.some(d => d.id === id) ? id : '';
}

async function subirFotos(files){
  files = [...files].filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
  if (!files.length){ toast('Elige fotos (JPG, PNG o las del móvil).'); return; }
  if (!S.yo){ abrirEntrada(2); return; }
  const dia = diaFotoPorDefecto(), pie = S.fotoPie.trim().slice(0, 140);
  S.subiendo = { hecho: 0, total: files.length, fallos: 0, formato: 0 };
  render();
  for (const f of files){
    try{
      const img = await cargarImagen(f);
      const grande = await aJpeg(img, FOTO_MAX, FOTO_Q);
      const mini = await aJpeg(img, MINI_MAX, MINI_Q);
      await rpc('subir_foto', {
        p_clave: S.clave, p_persona: S.yo.id, p_dia: dia, p_pie: pie,
        p_miniatura: await blobB64(mini.blob), p_datos: await blobB64(grande.blob),
        p_ancho: grande.w, p_alto: grande.h, p_tamano: grande.blob.size,
        p_tomada: f.lastModified ? new Date(f.lastModified).toISOString() : null
      });
    }catch(e){
      S.subiendo.fallos++;
      if (e.message === 'formato') S.subiendo.formato++;
      if (e.clave){ S.clave = null; store.del('clave'); toast('La clave familiar ha cambiado. Vuelve a entrar.'); break; }
    }
    S.subiendo.hecho++;
    if (S.view === 'fotos') render();
  }
  const r = S.subiendo; S.subiendo = null; S.fotoPie = '';
  const ok = r.hecho - r.fallos;
  if (!r.fallos) toast(ok === 1 ? 'Foto subida' : ok + ' fotos subidas');
  else if (r.formato === r.fallos) toast((ok ? ok + ' subidas. ' : '') + r.fallos + ' no se pueden leer en este navegador (prueba desde el móvil).');
  else toast((ok ? ok + ' subidas. ' : '') + r.fallos + ' han fallado. Revisa la conexión y vuelve a intentarlo.');
  S.fotos = null; await cargarFotos(); render();
}

async function fotoGrande(id){
  const r = await rpc('ver_foto', { p_clave: S.clave, p_id: id });
  if (!r) throw new Error('no existe');
  const bin = atob(r.datos); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: 'image/jpeg' });
}
const nombreFoto = (f, n) => 'Malaga-' + (f.dia ? diaLabel(f.dia).replace(/\s+/g, '-') : 'viaje') + '-' + String(n).padStart(3, '0') + '.jpg';
function guardarBlob(blob, nombreArchivo){
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: nombreArchivo, style: 'display:none' });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function abrirFoto(idx){
  const sheet = document.getElementById('sheet');
  const lista = S.fotos;
  const f = lista[idx];
  if (!f) return;
  let blob = null, url = null;
  const soltar = () => { if (url) URL.revokeObjectURL(url); url = null; };
  const cerrar = () => { soltar(); cerrarHoja(); };
  const ir = i => { soltar(); abrirFoto(i); };
  const img = h('img', { src: 'data:image/jpeg;base64,' + f.miniatura, alt: f.pie || 'Foto del viaje', class: 'foto-grande' });
  const meta = h('p', { class: 'small', style: 'margin:6px 0 0' },
    diaLabel(f.dia) + ' · subida por ' + (f.persona ? nombre(f.persona) : 'alguien'));
  const nombreArchivo = nombreFoto(f, lista.length - idx);
  const bGuardar = h('button', { class: 'btn sea', type: 'button', disabled: true, onclick: () => blob && guardarBlob(blob, nombreArchivo) }, 'Descargar');
  const puedeCompartir = !!(navigator.canShare && navigator.share);
  const bCompartir = puedeCompartir ? h('button', { class: 'btn ghost', type: 'button', disabled: true, onclick: async () => {
    if (!blob) return;
    const file = new File([blob], nombreArchivo, { type: 'image/jpeg' });
    try{ if (navigator.canShare({ files: [file] })) await navigator.share({ files: [file] }); else guardarBlob(blob, nombreArchivo); }catch{}
  } }, 'Guardar en el móvil') : null;
  const borrarYa = async (btn) => {
    btn.disabled = true; btn.textContent = 'Borrando…';
    try{ await rpc('borrar_foto', { p_clave: S.clave, p_id: f.id, p_persona: S.yo ? S.yo.id : null, p_admin: S.admin || null }); toast('Foto borrada'); cerrar(); S.fotos = null; await cargarFotos(); render(); }
    catch(e){ toast(/no_autorizado/.test(e.message) ? 'Solo quien subió la foto (o el organizador) puede borrarla.' : 'No se ha podido borrar.'); btn.disabled = false; btn.textContent = 'Sí, borrar'; }
  };
  const bBorrar = h('button', { class: 'btn ghost', type: 'button', style: 'color:var(--warn)', onclick: () => {
    const bSi = h('button', { class: 'btn danger', type: 'button', onclick: () => borrarYa(bSi) }, 'Sí, borrar');
    const conf = h('div', { class: 'alert', style: 'margin:12px 0 0' },
      h('p', { style: 'margin:0 0 10px' }, h('b', null, '¿Borrar esta foto?'), ' Se borra para todos y no se puede recuperar.'),
      h('div', { class: 'actions', style: 'margin:0' }, bSi,
        h('button', { class: 'btn ghost', type: 'button', onclick: () => { conf.replaceWith(acciones); } }, 'Cancelar')));
    acciones.replaceWith(conf);
  } }, 'Borrar');
  const puedeBorrar = !!S.admin || !!(S.yo && f.persona && f.persona === S.yo.id);
  const acciones = h('div', { class: 'actions' }, puedeBorrar ? bBorrar : null, bCompartir, bGuardar,
    h('button', { class: 'btn ghost', type: 'button', onclick: cerrar }, 'Cerrar'));
  const box = h('div', { class: 'sheet foto-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Foto del viaje' },
    h('div', { class: 'foto-marco' }, img,
      idx > 0 ? h('button', { class: 'foto-nav prev', type: 'button', 'aria-label': 'Foto anterior', onclick: () => ir(idx - 1) }, '‹') : null,
      idx < lista.length - 1 ? h('button', { class: 'foto-nav next', type: 'button', 'aria-label': 'Foto siguiente', onclick: () => ir(idx + 1) }, '›') : null),
    f.pie ? h('p', { style: 'margin:10px 0 0;font-weight:600' }, f.pie) : null,
    meta,
    puedeBorrar ? null : h('p', { class: 'small', style: 'margin:6px 0 0' },
      S.yo ? 'Solo puede borrarla ' + (f.persona ? nombre(f.persona) : 'el organizador') + (f.persona ? ' (quien la subió) o el organizador.' : '.') + ' Tú has entrado como ' + S.yo.nombre + '.'
           : 'Para borrar tus fotos, elige primero tu nombre arriba a la derecha.'),
    acciones);
  sheet.replaceChildren(box); sheet.hidden = false;
  fotoGrande(f.id).then(b => {
    if (sheet.firstChild !== box) return;
    blob = b; url = URL.createObjectURL(b); img.src = url;
    bGuardar.disabled = false; if (bCompartir) bCompartir.disabled = false;
  }).catch(() => { meta.append(' · no se ha podido cargar en grande'); });
}

let jszip = null;
function cargarZip(){
  if (window.JSZip) return Promise.resolve(window.JSZip);
  if (jszip) return jszip;
  jszip = new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
    s.onload = () => ok(window.JSZip); s.onerror = () => { jszip = null; ko(new Error('zip')); };
    document.head.append(s);
  });
  return jszip;
}
async function descargarDia(dia, label){
  if (S.subiendo || S.busy) return;
  S.busy = true; render();
  try{
    const [JSZip, ids] = await Promise.all([cargarZip(), rpc('ids_fotos', { p_clave: S.clave, p_dia: dia })]);
    if (!ids.length){ toast('No hay fotos para descargar.'); return; }
    const zip = new JSZip();
    for (let i = 0; i < ids.length; i++){
      toast('Preparando ' + (i + 1) + ' de ' + ids.length + '…');
      const r = await rpc('ver_foto', { p_clave: S.clave, p_id: ids[i].id });
      if (r) zip.file(nombreFoto({ dia: ids[i].dia }, i + 1), r.datos, { base64: true });
    }
    toast('Creando el archivo…');
    const blob = await zip.generateAsync({ type: 'blob' });
    guardarBlob(blob, 'Fotos-Malaga-' + label.replace(/\s+/g, '-') + '.zip');
    toast('Descarga lista: ' + ids.length + (ids.length === 1 ? ' foto' : ' fotos'));
  }catch{ toast('No se ha podido preparar la descarga. Revisa la conexión.'); }
  finally{ S.busy = false; render(); }
}

function viewFotos(){
  const sec = h('section', null, h('h2', null, 'Fotos del viaje'),
    h('p', { class: 'lead' }, 'Subid aquí vuestras fotos y todos las podréis ver y descargar.'));
  if (!BACKEND){ sec.append(avisoSinBackend()); return sec; }
  if (!S.clave){ sec.append(avisoEntrar('las fotos')); return sec; }
  if (S.fotos === null){ cargarFotos(); sec.append(h('p', { class: 'small' }, 'Cargando fotos…')); return sec; }
  if (S.fotosError){ sec.append(h('div', { class: 'notice' }, h('h3', null, 'Falta un paso'), 'Las fotos se activan cuando Gerardo ejecute el archivo fotos.sql en Supabase.')); return sec; }

  // Subir
  const dia = diaFotoPorDefecto();
  const input = h('input', { type: 'file', id: 'foto-file', accept: 'image/*', multiple: true, style: 'display:none',
    onchange: e => { const fs = e.target.files; if (fs && fs.length) subirFotos(fs); e.target.value = ''; } });
  const sub = S.subiendo;
  sec.append(h('div', { class: 'panel form' },
    h('h3', null, 'Subir fotos'),
    h('div', { class: 'row' },
      h('label', { class: 'f', for: 'foto-dia' }, 'De qué día son',
        h('select', { id: 'foto-dia', disabled: sub ? true : null, onchange: e => { S.fotoDia = e.target.value; } },
          S.viaje.dias.map(d => h('option', { value: d.id, selected: d.id === dia ? true : null }, d.wd + ' ' + d.dn + ' ' + d.mo + ' · ' + d.title)),
          h('option', { value: '', selected: dia === '' ? true : null }, 'Otro día'))),
      h('label', { class: 'f', for: 'foto-pie' }, 'Comentario (opcional)',
        h('input', { type: 'text', id: 'foto-pie', maxlength: '140', placeholder: 'Por ejemplo: comida en El Pimpi', value: S.fotoPie, disabled: sub ? true : null, oninput: e => { S.fotoPie = e.target.value; } }))),
    sub
      ? h('div', null,
          h('p', { style: 'margin:0 0 6px;font-weight:600' }, 'Subiendo ' + Math.min(sub.hecho + 1, sub.total) + ' de ' + sub.total + '…'),
          h('div', { class: 'progreso', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(sub.total), 'aria-valuenow': String(sub.hecho) },
            h('span', { style: 'width:' + Math.round(sub.hecho / sub.total * 100) + '%' })),
          h('p', { class: 'small', style: 'margin:6px 0 0' }, 'No cierres la app hasta que termine.'))
      : h('div', null, input,
          h('button', { class: 'btn sea', type: 'button', disabled: S.busy || null, onclick: () => { if (!S.yo){ abrirEntrada(2); return; } input.click(); } }, 'Elegir fotos'),
          h('p', { class: 'small', style: 'margin:8px 0 0' }, 'Puedes elegir varias a la vez. Se guardan en buena calidad para ver y compartir (lado mayor de 1600 px).'))));

  // Galería
  const res = S.fotosResumen || { total: 0, bytes: 0 };
  if (!S.fotos.length){
    sec.append(h('div', { class: 'notice' }, h('h3', null, 'Todavía no hay fotos'), 'Sé el primero: pulsa «Elegir fotos».'));
    return sec;
  }
  sec.append(h('div', { class: 'fotos-cab' },
    h('span', { class: 'small' }, res.total + (res.total === 1 ? ' foto' : ' fotos') + ' · ' + mb(res.bytes) + ' de unos 400 MB de espacio'),
    h('button', { class: 'btn ghost', type: 'button', style: 'padding:6px 12px', disabled: S.busy || null, onclick: () => descargarDia(null, 'todas') }, S.busy ? 'Preparando…' : 'Descargar todas')));
  const orden = [...S.viaje.dias.map(d => d.id), ''];
  const grupos = new Map(orden.map(id => [id, []]));
  S.fotos.forEach((f, i) => { (grupos.get(f.dia) || grupos.get('')).push(i); });
  for (const id of orden){
    const idxs = grupos.get(id);
    if (!idxs.length) continue;
    const label = diaLabel(id);
    sec.append(h('div', { class: 'sub-h fotos-dia' },
      h('span', null, label + ' · ' + idxs.length),
      h('button', { class: 'btn link', type: 'button', disabled: S.busy || null, onclick: () => descargarDia(id, label) }, 'Descargar el día')),
      h('div', { class: 'fotos-grid' }, idxs.map(i => {
        const f = S.fotos[i];
        return h('button', { class: 'foto-mini', type: 'button', onclick: () => abrirFoto(i),
          'aria-label': 'Ver foto' + (f.pie ? ': ' + f.pie : '') + ', subida por ' + (f.persona ? nombre(f.persona) : 'alguien') },
          h('img', { src: 'data:image/jpeg;base64,' + f.miniatura, alt: '', loading: 'lazy', decoding: 'async' }));
      })));
  }
  if (S.fotosHayMas) sec.append(h('div', { style: 'text-align:center;margin-top:14px' },
    h('button', { class: 'btn ghost', type: 'button', disabled: S.fotosCargando || null, onclick: () => cargarFotos(true) }, S.fotosCargando ? 'Cargando…' : 'Ver más fotos')));
  return sec;
}

/* ── Vista: tareas ──────────────────────────────────────────────────────── */
function botonBorrar(key, onYes){
  if (S.confirmar === key){
    return h('div', { class: 'confirm' }, '¿Borrar?',
      h('button', { class: 'btn danger', type: 'button', style: 'padding:5px 10px', onclick: () => { S.confirmar = null; onYes(); } }, 'Sí, borrar'),
      h('button', { class: 'btn ghost', type: 'button', style: 'padding:5px 10px', onclick: () => { S.confirmar = null; render(); } }, 'No'));
  }
  return h('button', { class: 'btn link', type: 'button', onclick: () => { S.confirmar = key; render(); } }, 'Borrar');
}
function selectPersona(id, value, onchange, vacio){
  return h('select', { id, onchange: e => onchange(e.target.value) },
    h('option', { value: '' }, vacio),
    personas().map(p => h('option', { value: p.id, selected: p.id === value ? true : null }, p.nombre)));
}
function viewTareas(){
  const sec = h('section', null, h('h2', null, 'Tareas y compras'),
    h('p', { class: 'lead' }, 'Lo que hay que hacer antes y durante el viaje. Cualquiera puede añadir, apuntarse y marcar como hecho.'));
  if (!BACKEND){ sec.append(avisoSinBackend()); return sec; }
  if (!S.clave || !S.datos){ sec.append(avisoEntrar('las tareas')); return sec; }
  const dias = ['', ...S.viaje.dias.map(d => d.wd + ' ' + d.dn)];
  const d = S.draftTarea;
  const tit = h('input', { type: 'text', id: 'nueva-tarea', maxlength: '120', placeholder: 'Por ejemplo: comprar el cava', value: d.titulo,
    oninput: e => { d.titulo = e.target.value; } });
  const dia = h('select', { id: 'nueva-tarea-dia', onchange: e => { d.dia = e.target.value; } },
    dias.map(x => h('option', { value: x, selected: x === d.dia ? true : null }, x || 'Sin día')));
  sec.append(h('form', { class: 'panel form', onsubmit: async e => {
    e.preventDefault();
    if (!d.titulo.trim()) return;
    if (await act('crear_tarea', { p_titulo: d.titulo.trim(), p_dia: d.dia, p_responsable: null }, 'Tarea añadida')){
      S.draftTarea = { titulo: '', dia: '' }; render();
    }
  } }, h('h3', null, 'Añadir tarea'),
    h('div', { class: 'row' }, h('label', { class: 'f', for: 'nueva-tarea' }, 'Qué hay que hacer', tit), h('label', { class: 'f', for: 'nueva-tarea-dia' }, 'Para qué día', dia)),
    h('div', null, h('button', { class: 'btn sea', type: 'submit', disabled: S.busy || null }, 'Añadir'))));

  const fila = t => h('li', { class: 'task' + (t.hecha ? ' done' : '') },
    h('input', { type: 'checkbox', id: 'tk-' + t.id, checked: t.hecha, disabled: S.busy || null, 'aria-label': 'Hecha',
      onchange: e => act('actualizar_tarea', { p_id: t.id, p_hecha: e.target.checked, p_responsable: t.responsable }, e.target.checked ? 'Hecho' : null) }),
    h('div', { style: 'min-width:0' },
      h('label', { class: 't', for: 'tk-' + t.id }, t.titulo),
      h('div', { class: 'meta' },
        t.dia ? h('span', { class: 'chip' }, t.dia) : null,
        selectPersona('rs-' + t.id, t.responsable, val => act('actualizar_tarea', { p_id: t.id, p_hecha: t.hecha, p_responsable: val || null }), 'Sin responsable'),
        S.yo && t.responsable !== S.yo.id && !t.hecha ? h('button', { class: 'btn link', type: 'button',
          onclick: () => act('actualizar_tarea', { p_id: t.id, p_hecha: t.hecha, p_responsable: S.yo.id }, 'Te la has apuntado') }, 'Me encargo yo') : null)),
    botonBorrar('t' + t.id, () => act('borrar_tarea', { p_id: t.id }, 'Tarea borrada')));
  const pend = S.datos.tareas.filter(t => !t.hecha), hechas = S.datos.tareas.filter(t => t.hecha);
  sec.append(h('div', { class: 'sub-h' }, 'Pendientes · ' + pend.length),
    pend.length ? h('ul', { class: 'tasks' }, pend.map(fila)) : h('p', { class: 'small' }, 'No queda nada pendiente.'));
  if (hechas.length) sec.append(h('div', { class: 'sub-h' }, 'Hechas · ' + hechas.length), h('ul', { class: 'tasks' }, hechas.map(fila)));
  return sec;
}

/* ── Vista: gastos ──────────────────────────────────────────────────────── */
function cuentas(gastos){
  const saldo = new Map(), pagado = new Map(), debe = new Map();
  const add = (m, k, v) => m.set(k, (m.get(k) || 0) + v);
  let total = 0;
  for (const g of gastos){
    const c = Math.round(Number(g.importe) * 100);
    total += c;
    add(pagado, g.pagador, c); add(saldo, g.pagador, c);
    const n = g.reparto.length, base = Math.floor(c / n);
    let resto = c - base * n;
    g.reparto.forEach(p => { const parte = base + (resto-- > 0 ? 1 : 0); add(debe, p, parte); add(saldo, p, -parte); });
  }
  const deudores = [], acreedores = [];
  for (const [p, s] of saldo){ if (s < 0) deudores.push([p, -s]); else if (s > 0) acreedores.push([p, s]); }
  deudores.sort((a, b) => b[1] - a[1]); acreedores.sort((a, b) => b[1] - a[1]);
  const pagos = [];
  let i = 0, j = 0;
  while (i < deudores.length && j < acreedores.length){
    const m = Math.min(deudores[i][1], acreedores[j][1]);
    if (m > 0) pagos.push({ de: deudores[i][0], a: acreedores[j][0], c: m });
    deudores[i][1] -= m; acreedores[j][1] -= m;
    if (!deudores[i][1]) i++;
    if (!acreedores[j][1]) j++;
  }
  return { total, saldo, pagado, debe, pagos };
}
function viewGastos(){
  const sec = h('section', null, h('h2', null, 'Gastos compartidos'),
    h('p', { class: 'lead' }, 'Apuntad lo que pague cada uno y la app calcula cómo quedar en paz al final.'));
  if (!BACKEND){ sec.append(avisoSinBackend()); return sec; }
  if (!S.clave || !S.datos){ sec.append(avisoEntrar('los gastos')); return sec; }
  const ps = personas();
  if (!ps.length){ sec.append(h('div', { class: 'notice' }, 'Todavía no hay nadie apuntado. Pulsa tu nombre arriba para añadirte.')); return sec; }

  const gastos = S.datos.gastos;
  const c = cuentas(gastos);
  if (gastos.length){
    const resumen = h('div', { class: 'panel' },
      h('div', { class: 'kpi' }, h('span', { class: 'big' }, fmt(c.total)), h('span', { class: 'small' }, 'gastado entre todos · ' + gastos.length + (gastos.length === 1 ? ' gasto' : ' gastos'))),
      h('ul', { class: 'balances' }, ps.filter(p => c.pagado.has(p.id) || c.debe.has(p.id)).map(p => {
        const s = c.saldo.get(p.id) || 0;
        return h('li', null, h('span', { class: 'nm' }, p.nombre),
          h('span', { class: 'money ' + (s > 0 ? 'pos' : s < 0 ? 'neg' : '') }, (s > 0 ? '+' : '') + fmt(s)),
          h('span', { class: 'sm' }, 'Ha pagado ' + fmt(c.pagado.get(p.id) || 0) + ' · le toca ' + fmt(c.debe.get(p.id) || 0)));
      })));
    sec.append(resumen);
    sec.append(h('div', { class: 'sub-h' }, 'Para quedar en paz'),
      c.pagos.length ? h('ul', { class: 'settle' }, c.pagos.map(x => h('li', null, h('b', null, nombre(x.de)), ' paga ', h('b', { class: 'money' }, fmt(x.c)), ' a ', h('b', null, nombre(x.a)))))
        : h('p', { class: 'small' }, 'Estáis en paz.'));
  }

  if (!S.draftGasto) S.draftGasto = { concepto: '', importe: '', pagador: S.yo ? S.yo.id : '', reparto: ps.map(p => p.id), fecha: hoyISO() };
  const d = S.draftGasto;
  d.reparto = d.reparto.filter(id => ps.some(p => p.id === id));
  const err = h('p', { class: 'err', hidden: true });
  const form = h('form', { class: 'panel form', style: 'margin-top:16px', onsubmit: async e => {
    e.preventDefault();
    const imp = Number(String(d.importe).replace(/\s/g, '').replace(',', '.'));
    if (!d.concepto.trim() || !(imp > 0) || !d.pagador || !d.reparto.length){
      err.textContent = 'Rellena qué es, el importe, quién pagó y entre quién se reparte.'; err.hidden = false; return;
    }
    if (await act('crear_gasto', { p_concepto: d.concepto.trim(), p_importe: Math.round(imp * 100) / 100, p_pagador: d.pagador, p_reparto: d.reparto, p_fecha: d.fecha || null }, 'Gasto apuntado')){
      S.draftGasto = null; render();
    }
  } },
    h('h3', null, 'Apuntar gasto'),
    h('div', { class: 'row' },
      h('label', { class: 'f', for: 'g-concepto' }, 'Qué es', h('input', { type: 'text', id: 'g-concepto', maxlength: '80', placeholder: 'Por ejemplo: compra del súper', value: d.concepto, oninput: e => { d.concepto = e.target.value; } })),
      h('label', { class: 'f', for: 'g-importe' }, 'Importe (€)', h('input', { type: 'text', inputmode: 'decimal', id: 'g-importe', placeholder: '0,00', value: d.importe, oninput: e => { d.importe = e.target.value; } }))),
    h('div', { class: 'row' },
      h('label', { class: 'f', for: 'g-pagador' }, 'Pagó', selectPersona('g-pagador', d.pagador, v => { d.pagador = v; }, 'Elige quién')),
      h('label', { class: 'f', for: 'g-fecha' }, 'Fecha', h('input', { type: 'date', id: 'g-fecha', value: d.fecha, oninput: e => { d.fecha = e.target.value; } }))),
    h('fieldset', { style: 'border:0;padding:0;margin:0;min-width:0' },
      h('legend', { class: 'f', style: 'font-size:13px;font-weight:600;color:var(--muted);margin-bottom:6px' }, 'Entre quién se reparte'),
      h('div', { class: 'checks' }, ps.map(p => h('label', null,
        h('input', { type: 'checkbox', id: 'g-r-' + p.id, checked: d.reparto.includes(p.id), onchange: e => {
          d.reparto = e.target.checked ? [...new Set([...d.reparto, p.id])] : d.reparto.filter(x => x !== p.id);
        } }), p.nombre)))),
    err,
    h('div', null, h('button', { class: 'btn sea', type: 'submit', disabled: S.busy || null }, 'Apuntar')));
  sec.append(form);

  if (gastos.length){
    sec.append(h('div', { class: 'sub-h' }, 'Todos los gastos'),
      h('ul', { class: 'glist' }, gastos.map(g => h('li', { class: 'gitem' },
        h('span', { class: 'c' }, g.concepto),
        h('span', { class: 's' }, new Date(g.fecha + 'T00:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }) + ' · pagó ' + nombre(g.pagador) + ' · entre ' + g.reparto.length),
        h('span', { class: 'a' }, h('span', { class: 'money' }, fmt(Math.round(Number(g.importe) * 100))),
          botonBorrar('g' + g.id, () => act('borrar_gasto', { p_id: g.id }, 'Gasto borrado')))))));
  }
  return sec;
}

/* ── Vista: info ────────────────────────────────────────────────────────── */
function tarjetaOrganizador(){
  if (S.admin) return h('div', { class: 'card' }, h('div', { class: 'zone' }, 'Organizador'), h('h3', null, 'Modo organizador activado'),
    h('p', null, 'En este móvil puedes borrar cualquier foto. El resto solo puede borrar las que ha subido.'),
    h('button', { class: 'btn ghost', type: 'button', onclick: () => { S.admin = null; store.del('admin'); render(); toast('Modo organizador desactivado'); } }, 'Desactivar en este móvil'));
  const inp = h('input', { type: 'password', id: 'admin-clave', autocomplete: 'off', placeholder: 'Clave de organizador', 'aria-label': 'Clave de organizador' });
  const activar = async () => {
    const v = inp.value.trim(); if (!v) return;
    try{
      const ok = await rpc('comprobar_admin', { p_clave: S.clave, p_admin: v });
      if (ok){ S.admin = v; store.set('admin', v); render(); toast('Modo organizador activado'); }
      else { toast('Esa clave de organizador no es correcta.'); inp.value = ''; }
    }catch(e){ toast(/comprobar_admin|does not exist/.test(e.message) ? 'Falta preparar la base de datos (fotos_borrar.sql).' : 'No se ha podido comprobar. Revisa la conexión.'); }
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') activar(); });
  return h('div', { class: 'card' }, h('div', { class: 'zone' }, 'Organizador'), h('h3', null, 'Modo organizador'),
    h('p', null, 'Solo para quien organiza el viaje: permite borrar cualquier foto desde este móvil.'),
    h('div', { class: 'row', style: 'display:flex;gap:8px;flex-wrap:wrap' }, inp, h('button', { class: 'btn sea', type: 'button', onclick: activar }, 'Activar')));
}

function tarjetaCasa(publica){
  const c = S.clave && S.privado && S.privado.casa;
  if (!c) return h('div', { class: 'card' }, h('div', { class: 'zone' }, 'La casa'), h('h3', null, publica.titulo), h('p', null, publica.detalle),
    BACKEND && !S.clave ? h('button', { class: 'btn sea', type: 'button', onclick: () => abrirEntrada(1) }, 'Entrar') : null);
  return h('div', { class: 'card' }, h('div', { class: 'zone' }, 'La casa'), h('h3', null, c.titulo), h('p', null, c.detalle),
    h('div', { class: 'links' }, h('a', { href: mapa(c.mapa), target: '_blank', rel: 'noopener' }, 'Ver en el mapa'),
      c.url ? h('a', { href: c.url, target: '_blank', rel: 'noopener' }, 'Ver la casa en Booking') : null));
}
function viewInfo(){
  const p = S.viaje.practico;
  const celda = v => { const m = /^([xh]):(.*)$/.exec(v); return m ? h('td', { class: m[1] }, m[2]) : h('td', { class: 'o' }, v); };
  const instalar = S.installPrompt
    ? h('button', { class: 'btn sea', type: 'button', onclick: async () => { S.installPrompt.prompt(); S.installPrompt = null; render(); } }, 'Instalar la app')
    : h('p', null, 'iPhone: abre la web en Safari, pulsa Compartir y luego «Añadir a pantalla de inicio». Android: menú de Chrome y «Instalar aplicación».');
  const compartir = h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
    const url = location.origin + location.pathname;
    try{
      if (navigator.share) await navigator.share({ title: 'Málaga en familia', text: 'Plan del viaje a Málaga', url });
      else { await navigator.clipboard.writeText(url); toast('Enlace copiado'); }
    }catch{}
  } }, 'Compartir el enlace');
  return h('section', null,
    h('h2', null, 'Información práctica'),
    h('p', { class: 'lead' }, S.viaje.grupo + '. Desayunos en casa, comidas fuera.'),
    h('div', { class: 'cards' },
      tarjetaCasa(p.casa),
      h('div', { class: 'card' }, h('div', { class: 'zone' }, 'En el móvil'), h('h3', null, 'Tenla como una app'), instalar,
        h('div', { style: 'margin-top:10px' }, compartir)),
      S.clave ? tarjetaOrganizador() : null),
    h('div', { class: 'group' }, h('h3', null, 'Horarios de estos días'),
      h('div', { class: 'tblwrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Lugar'), p.horarios.cols.map(c => h('th', null, c)))),
        h('tbody', null, p.horarios.filas.map(f => h('tr', null, h('td', null, f[0]), f.slice(1).map(celda)))))),
      h('p', { class: 'small' }, p.horarios.nota)),
    h('div', { class: 'group' }, h('h3', null, 'Consejos'),
      h('div', { class: 'cards' }, p.tarjetas.map(t => h('div', { class: 'card' }, h('div', { class: 'zone' }, t.zona), h('h3', null, t.titulo), h('p', null, t.texto))))),
    h('footer', { class: 'foot' }, 'Plan actualizado el ' + new Date(S.viaje.actualizado + 'T00:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' }) + '. Confirmad horarios unos días antes del viaje.'));
}

/* ── Render y rutas ─────────────────────────────────────────────────────── */
const VIEWS = { plan: viewPlan, reservas: viewReservas, comer: viewComer, fotos: viewFotos, tareas: viewTareas, gastos: viewGastos, info: viewInfo };
function render(){
  if (!S.viaje) return;
  renderHeader(); renderBanner(); renderTabs();
  const main = document.getElementById('main');
  main.replaceChildren(VIEWS[S.view]());
}

function diaPorDefecto(){
  const hoy = hoyISO();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(hoy);
  const id = 'dia-' + Number(m[3]);
  if ((m[1] === '2026' && m[2] === '12') || (m[1] === '2027' && m[2] === '01')) {
    if (S.viaje.dias.some(d => d.id === id)) return id;
  }
  return store.get('dia') || S.viaje.dias[0].id;
}
function route(){
  const hsh = location.hash.slice(1);
  const prev = S.view + (S.dia || '');
  let scrollTo = null;
  if (S.viaje.dias.some(d => d.id === hsh)){ S.view = 'plan'; S.dia = hsh; store.set('dia', hsh); }
  else if (hsh === 'nochevieja'){ S.view = 'plan'; S.dia = 'dia-31'; scrollTo = 'nochevieja'; }
  else if (VIEWS[hsh]) S.view = hsh;
  else { S.view = 'plan'; }
  if (!S.dia) S.dia = diaPorDefecto();
  S.confirmar = null;
  render();
  if (S.view === 'reservas' && S.docs !== null) cargarDocs();
  if (scrollTo){ const el = document.getElementById(scrollTo); if (el) el.scrollIntoView({ block: 'start' }); }
  else if (prev !== S.view + (S.dia || '')) window.scrollTo(0, 0);
}

async function init(){
  try{
    const r = await fetch('data/viaje.json', { cache: 'no-cache' });
    S.viaje = await r.json();
  }catch{
    document.getElementById('main').replaceChildren(h('p', { class: 'loading' }, 'No se ha podido cargar el plan. Revisa la conexión y vuelve a abrir la app.'));
    return;
  }
  window.addEventListener('hashchange', route);
  cuentaAtras(); setInterval(cuentaAtras, 1000);
  route();
  if (BACKEND && S.clave) sync();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync({ quiet: true }); });
  setInterval(() => { if (document.visibilityState === 'visible') sync({ quiet: true }); }, 45000);
  document.getElementById('sheet').addEventListener('click', e => { if (e.target.id === 'sheet') cerrarHoja(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !document.getElementById('sheet').hidden) cerrarHoja(); });
}

window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installPrompt = e; if (S.view === 'info') render(); });
if ('serviceWorker' in navigator && location.protocol === 'https:'){
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
init();
