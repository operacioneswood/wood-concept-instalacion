// ─────────────────────────────────────────────────────────────
// js/portal_fuente.js — Instalación conectada con la Bitácora
//
// Instalación lee y guarda todo por medio de PlantaAPI (clickup.js). Este archivo decide por dónde:
//
//   · Administrador con la sesión de la Bitácora iniciada → lee y guarda en la Bitácora.
//     Lo que cambia ahí se copia a ClickUp.
//   · Todos los demás, antes del cambio → ClickUp, como siempre.
//   · Todos los demás, con "Sistema oficial" prendido → la Bitácora, sin cuenta, por las
//     funciones públicas instalacion_leer / instalacion_guardar (SQL 45).
//
// En todos los casos las pantallas reciben las OPs con la misma forma.
// Va después de clickup.js y antes de app.js.
// ─────────────────────────────────────────────────────────────
(function () {
  if (typeof PlantaAPI === 'undefined') return;

  // ── ¿Por dónde se lee y se guarda? ──
  const RECUERDO = 'wi_modo';
  const LLAVE_PORTAL = 'wi_tasks_cache_portal';
  const CU = {};
  ['fetchOPs', 'setField', 'removeField', 'setDueDate', 'clearDueDate', 'setStatus', 'markComplete'].forEach(n => { if (PlantaAPI[n]) CU[n] = PlantaAPI[n]; });
  const CU_LLAVE = PlantaAPI._CACHE_KEY, CU_TTL = PlantaAPI._CACHE_TTL;
  const PO = {};                          // las mismas funciones, contra la Bitácora
  const esUuid = x => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(x || ''));   // los campos de ClickUp tienen id largo
  let decision = null, fuente = null, escuchando = false;
  try { if (['portal', 'abierto'].includes(localStorage.getItem(RECUERDO))) PlantaAPI._CACHE_KEY = LLAVE_PORTAL; } catch (e) { /* nada */ }

  // ── Con "Sistema oficial" prendido: se lee y se guarda en la Bitácora también sin cuenta ──
  const OFICIAL = 'wi_oficial';
  const oficialRecordado = () => { try { return localStorage.getItem(OFICIAL) === '1'; } catch (e) { return false; } };
  const recordar = v => { try { localStorage.setItem(OFICIAL, v ? '1' : '0'); } catch (e) { /* nada */ } };
  const publico = () => {
    const c = (typeof DB !== 'undefined' && DB._sb) || (typeof VistaProyectos !== 'undefined' && VistaProyectos.sb) || null;
    return c ? c.schema('public') : null;
  };
  async function esOficial() {
    for (let i = 0; i < 30 && !publico(); i++) await new Promise(r => setTimeout(r, 100));
    try {
      const c = publico();
      const r = c ? await c.rpc('instalacion_oficial') : null;
      if (r && !r.error) { recordar(r.data === true); return r.data === true; }
    } catch (e) { /* sin red: vale lo último que se supo */ }
    return oficialRecordado();
  }
  async function leerAbierto() {
    const c = publico();
    if (!c) throw new Error('No cargó la conexión con la Bitácora. Recarga la página.');
    const r = await c.rpc('instalacion_leer');
    if (r.error) throw new Error(r.error.message);
    if (!r.data || !r.data.oficial) { recordar(false); decision = null; throw new Error('La Bitácora cambió de modo. Recarga la página.'); }
    P.estados = r.data.estados || [];
    P.campos = new Map((r.data.campos || []).map(x => [x.clave, x]));
    return r.data;
  }
  async function guardarAbierto(id, que, valor) {
    const r = await publico().rpc('instalacion_guardar', {
      p_id: String(id), p_que: que, p_valor: valor === null || valor === undefined || valor === '' ? null : String(valor),
    });
    if (r.error) throw new Error(r.error.message);
    return r.data;
  }

  async function decidir() {
    try {
      for (let i = 0; i < 40 && !(typeof VistaProyectos !== 'undefined' && VistaProyectos.sb); i++) await new Promise(r => setTimeout(r, 100));
      const sb = typeof VistaProyectos !== 'undefined' ? VistaProyectos.sb : null;
      if (!sb) return (await esOficial()) ? 'abierto' : 'clickup';
      if (!escuchando) {
        escuchando = true;
        sb.auth.onAuthStateChange(ev => {       // al entrar o salir, se vuelve a decidir
          if (ev !== 'SIGNED_IN' && ev !== 'SIGNED_OUT') return;
          setTimeout(async () => {
            const antes = fuente;
            decision = null;
            const ahora = await modo();
            if (antes && ahora !== antes) sincronizar();
          }, 0);
        });
      }
      const { data } = await sb.auth.getSession();
      if (data && data.session) {
        const r = await sb.from('usuarios').select('es_admin').eq('auth_id', data.session.user.id).maybeSingle();
        if (r.data && r.data.es_admin) return 'portal';
      }
      return (await esOficial()) ? 'abierto' : 'clickup';
    } catch (e) { return oficialRecordado() ? 'abierto' : 'clickup'; }
  }
  const modo = () => decision || (decision = decidir());
  const enPortal = async () => (fuente || await modo()) !== 'clickup';

  function marca(texto) {                 // etiqueta discreta: solo la ve quien está leyendo de la Bitácora
    let b = document.getElementById('pf-marca');
    if (!texto) { if (b) b.remove(); return; }
    if (!document.body) return;
    if (!b) {
      b = document.createElement('div');
      b.id = 'pf-marca';
      b.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;background:#1f1a15;color:#fff;border-radius:99px;padding:4px 12px;font:500 12px DM Sans,Inter,sans-serif;opacity:.85;pointer-events:none';
      document.body.appendChild(b);
    }
    b.textContent = texto;
  }

  function usar(f) {
    fuente = f;
    PlantaAPI._CACHE_KEY = f !== 'clickup' ? LLAVE_PORTAL : CU_LLAVE;
    PlantaAPI._CACHE_TTL = f !== 'clickup' ? 60 * 1000 : CU_TTL;
    try { localStorage.setItem(RECUERDO, f); } catch (e) { /* nada */ }
    marca('');   // ya no hace falta avisar de dónde salen los datos
    // Sin cuenta de Google (entrada como instalador): no se ve la pestaña Proyectos
    document.documentElement.classList.toggle('pf-invitado', f === 'abierto');
    if (!document.getElementById('pf-invitado-css') && document.head) {
      const st = document.createElement('style');
      st.id = 'pf-invitado-css';
      st.textContent = '.pf-invitado .nav-btn[data-screen="proyectos"] { display: none !important; }';
      document.head.appendChild(st);
    }
  }

  PlantaAPI.fetchOPs = async function (opts) {
    const m = await modo();
    if (m !== 'clickup') {
      try { usar(m); return await leerPortal.call(this, opts); }
      catch (e) {
        if (m === 'abierto' || oficialRecordado()) throw e;   // ya es oficial: no se muestran datos viejos de ClickUp
        console.warn('[Bitácora] no respondió, se lee ClickUp:', e.message);
        usar('clickup');
        marca('⚠ Leyendo ClickUp: la Bitácora no respondió');
        return CU.fetchOPs.call(this, opts);
      }
    }
    usar('clickup');
    return CU.fetchOPs.call(this, opts);
  };
  // Los campos se mandan según de dónde vino su id; estados y fecha límite, según lo que se está leyendo
  ['setField', 'removeField'].forEach(n => {
    if (CU[n]) PlantaAPI[n] = function (id, clave, ...mas) {
      if (!esUuid(clave)) return PO[n](id, clave, ...mas);
      if (oficialRecordado()) return Promise.reject(new Error('Esta página quedó abierta desde antes del cambio. Recárgala y vuelve a intentar.'));
      return CU[n].call(PlantaAPI, id, clave, ...mas);
    };
  });
  ['setDueDate', 'clearDueDate', 'setStatus', 'markComplete'].forEach(n => {
    if (CU[n]) PlantaAPI[n] = async function (...a) {
      return (await enPortal()) && PO[n] ? PO[n](...a) : CU[n].apply(PlantaAPI, a);
    };
  });

  const P = {
    sb: null,
    estados: [],            // estados de OP del portal
    campos: new Map(),      // clave → { clave, tipo, opciones }
    origen: new Map(),      // id del ítem → 'portal' | 'clickup'
    oficial: false,         // config.portal_oficial
    colas: new Map(),       // id → promesa: los guardados de un mismo ítem van uno tras otro
    pendienteSesion: false,
    enganchado: false,
  };


  // Estado del portal (normalizado) → cómo lo ve la app
  const INSTALACION = new Set(['sin comenzar', 'en proceso', 'retoques', 'en reparacion']);   // "En Instalación" + estatus
  const FABRICA = {                                                                          // lo que sigue en fábrica (Cronograma)
    'corte': 'corte', 'enchape': 'enchape', 'pendiente chapilla': 'pendiente chapilla',
    'en ebanisteria': 'en ebanisteria', 'en pintura': 'en pintura', 'reproceso': 'reproceso', 'pendiente por obra': 'pendiente por obra',
  };

  // ── Conexión ───────────────────────────────────────────────
  async function cliente() {
    for (let i = 0; i < 60 && !(typeof VistaProyectos !== 'undefined' && VistaProyectos.sb); i++) await new Promise(r => setTimeout(r, 100));
    if (typeof VistaProyectos === 'undefined' || !VistaProyectos.sb) throw new Error('Fuente PORTAL: no cargó la conexión con el portal. Recarga la página.');
    const sb = VistaProyectos.sb;
    const { data } = await sb.auth.getSession();
    if (!data || !data.session) {
      P.pendienteSesion = true;
      if (!P.enganchado) {
        P.enganchado = true;
        sb.auth.onAuthStateChange(ev => {       // al entrar con Google, la app se actualiza sola
          if (ev === 'SIGNED_IN' && P.pendienteSesion) { P.pendienteSesion = false; if (typeof App !== 'undefined') App._sync({ force: true }); }
        });
      }
      throw new Error('Fuente PORTAL: entra a la pestaña "Proyectos", inicia sesión con Google y toca ↻.');
    }
    P.sb = sb;
    return sb;
  }

  async function meta() {
    if (fuente === 'abierto') { if (!P.estados.length || !P.campos.size) await leerAbierto(); return null; }
    const sb = await cliente();
    if (!P.estados.length || !P.campos.size) {
      const [re, rc] = await Promise.all([
        sb.from('estados').select('aplica, clave, nombre, clickup_equivale').eq('aplica', 'op'),
        sb.from('campos').select('clave, tipo, opciones'),
      ]);
      if (re.error) throw new Error(re.error.message);
      if (rc.error) throw new Error(rc.error.message);
      P.estados = re.data || [];
      P.campos = new Map((rc.data || []).map(c => [c.clave, c]));
    }
    return sb;
  }

  const D = v => { if (!v) return null; const d = new Date(v); return isNaN(d) ? null : d; };
  const opcion = (clave, id) => {
    const c = P.campos.get(clave);
    const o = c && (c.opciones || []).find(x => x.id === id);
    return o ? o.nombre : null;
  };
  const opciones = clave => Object.fromEntries((((P.campos.get(clave) || {}).opciones) || []).map(o => [normStr(o.nombre), o.id]));
  const nombres = clave => [...new Set((((P.campos.get(clave) || {}).opciones) || []).map(o => o.nombre).filter(Boolean))].sort();
  const nombreEstado = clave => { const e = P.estados.find(x => x.clave === clave); return (e ? e.nombre : String(clave || '')).toUpperCase(); };

  // ── Leer: el portal → la forma que Instalación espera ──────
  const leerPortal = async function ({ force = false, onProgress } = {}) {
    const prog = m => { if (onProgress) onProgress(m); };
    if (!force) {
      const c = this._getCache();
      if (c && c.fuente === 'portal' && Date.now() - c.timestamp < this._CACHE_TTL) { prog('⚡ Datos en caché'); return c; }
    }
    prog('Conectando con el portal...');
    let filas;
    if (fuente === 'abierto') { filas = await leerAbierto(); P.oficial = true; }
    else {
    const sb = await meta();
    const [rv, rg] = await Promise.all([
      sb.rpc('vista_proyectos', { p_con_cerrados: true }),
      sb.from('config').select('valor').eq('clave', 'portal_oficial').maybeSingle(),
    ]);
    if (rv.error) throw new Error(rv.error.message);
    P.oficial = !!(rg.data && (rg.data.valor === true || rg.data.valor === 'true'));
    recordar(P.oficial);
    filas = rv.data || { proyectos: [], ops: [] };
    }
    prog('Procesando ' + (filas.proyectos.length + filas.ops.length) + ' ítems...');

    P.origen = new Map();
    for (const it of filas.proyectos.concat(filas.ops)) P.origen.set(String(it.id), it.origen);
    const visible = it => it.origen !== 'portal' || !/PR[ÁA]CTICA/i.test(it.nombre || '');   // todo menos las prácticas viejas

    // Igual que con ClickUp: no se muestran las piezas de un proyecto ya cerrado ("proyecto terminado" / "cancelado")
    const proy = new Map(filas.proyectos.filter(visible).filter(p => !PROJECT_CLOSED_STATUSES.has(normStr(p.estado))).map(p => [p.id, p]));

    const parse = (r, p, status, estatus) => {
      const v = r.valores || {};
      return {
        id: r.id, name: r.nombre || '',
        noOp: v.no_op !== undefined && v.no_op !== null ? String(v.no_op) : '',
        parent: r.padre_id, parentId: r.padre_id, project: p.nombre,
        status, statusRaw: nombreEstado(r.estado),
        fechaEmpaque: D(v.fecha_de_empaque), envioInstalacion: D(v.envio_para_instalacion), inicioInstalacion: D(v.inicio_de_instalacion),
        estatusInstalacion: estatus, instalador: opcion('instaladores', v.instaladores),
        envioFabrica: D(v.envio_a_fabrica), salidaFabrica: D(r.fecha_limite),
        finInstalacion: v.fin_de_instalacion ? String(v.fin_de_instalacion).slice(0, 10) : null,   // "YYYY-MM-DD" (la tarjeta lo muestra como "Fin instalación")
      };
    };

    const installOps = [], ops = [];
    for (const r of filas.ops) {
      const p = proy.get(r.padre_id);
      if (!p || !visible(r)) continue;
      const n = normStr(r.estado);
      if (n === 'empaque') installOps.push(parse(r, p, 'empaque', null));
      else if (INSTALACION.has(n)) installOps.push(parse(r, p, 'en instalacion', nombreEstado(r.estado)));
      else if (n === 'completado') installOps.push(parse(r, p, 'completo', null));
      else if (FABRICA[n]) ops.push(parse(r, p, FABRICA[n], null));
    }

    // El desplegable de "estatus de instalación": cada opción es un estado del portal
    const estatusOpts = {};
    for (const e of P.estados) if (INSTALACION.has(normStr(e.clave)) || normStr(e.clave) === 'completado') estatusOpts[normStr(e.nombre)] = e.clave;

    const fieldIds = {
      noOp: 'no_op', fechaEmpaque: 'fecha_de_empaque', envioInstalacion: 'envio_para_instalacion', inicioInstalacion: 'inicio_de_instalacion',
      estatusInstalacion: '__estatus__', estatusInstalacionOpts: estatusOpts,
      instaladores: 'instaladores', instaladorOpts: opciones('instaladores'), envioFabrica: 'envio_a_fabrica',
    };
    const result = {
      installOps, ops, instaladoresList: nombres('instaladores'), fieldIds, completoStatus: 'completo',
      lastSync: Date.now(), fuente: 'portal',
    };
    this._setCache(result);
    P.ultima = Date.now();
    prog(installOps.length + ' OPs en empaque/instalación, ' + ops.length + ' en fábrica.');
    return result;
  };

  // ── Guardar: Instalación → el portal ───────────────────────
  // Los guardados de un mismo ítem van uno tras otro
  function enCola(id, fn) {
    const k = String(id);
    const antes = P.colas.get(k) || Promise.resolve();
    const sigue = antes.catch(() => {}).then(fn);
    P.colas.set(k, sigue);
    sigue.catch(() => {}).then(() => { if (P.colas.get(k) === sigue) P.colas.delete(k); });
    return sigue;
  }

  async function actualizar(id, cambios) {
    const sb = await cliente();
    const r = await sb.from('items').update(cambios).eq('id', String(id)).select('id');
    if (r.error) throw new Error(r.error.message);
    if (!r.data || !r.data.length) throw new Error('La Bitácora no aceptó el cambio (¿tu usuario puede editar ahí?).');
  }

  async function ponerValor(id, clave, valor) {
    const sb = await cliente();
    const r = await sb.from('items').select('valores').eq('id', String(id)).single();     // se lee de nuevo para no pisar otros campos
    if (r.error) throw new Error(r.error.message);
    const v = Object.assign({}, r.data.valores || {});
    if (valor === null || valor === undefined || valor === '') delete v[clave]; else v[clave] = valor;
    await actualizar(id, { valores: v });
  }

  // Busca el estado por clave, nombre o por cómo se llamaba en ClickUp ("completo", "en instalación"…)
  function buscarEstado(nombre) {
    const n = normStr(nombre);
    return P.estados.find(x => normStr(x.clave) === n || normStr(x.nombre) === n)
      || P.estados.find(x => (x.clickup_equivale || []).some(c => normStr(c) === n));
  }

  PO.setField = function (taskId, clave, value) {
    return enCola(taskId, async () => {
      await meta();
      if (clave === '__estatus__') {                       // el "estatus de instalación" es el estado del portal
        const e = buscarEstado(value);
        if (!e) throw new Error('El portal no tiene el estado "' + value + '".');
        if (fuente === 'abierto') { await guardarAbierto(taskId, 'estado', e.clave); return {}; }
        await actualizar(taskId, { estado: e.clave });
        return {};
      }
      const c = P.campos.get(clave);
      let v = value;
      if (c && c.tipo === 'fecha' && value !== null && value !== undefined && value !== '') v = new Date(Number(value)).toISOString();
      if (fuente === 'abierto') { await guardarAbierto(taskId, clave, v); return {}; }
      await ponerValor(taskId, clave, v);
      return {};
    });
  };
  PO.removeField = function (taskId, clave) {
    return enCola(taskId, async () => {
      if (fuente === 'abierto') { await guardarAbierto(taskId, clave, null); return; }
      await ponerValor(taskId, clave, null);
    });
  };
  PO.setStatus = function (taskId, nombre) {
    return enCola(taskId, async () => {
      await meta();
      const e = buscarEstado(nombre);
      if (!e) throw new Error('El portal no tiene el estado "' + nombre + '".');
      if (fuente === 'abierto') { await guardarAbierto(taskId, 'estado', e.clave); return {}; }
      await actualizar(taskId, { estado: e.clave });
      return {};
    });
  };

  // ── Reprocesos: antes cambiaban el estado de la OP directo en ClickUp; ahora lo hacen en el portal ──
  if (typeof Reprocesos !== 'undefined') {
    const cuClickUp = Reprocesos._cu;
    Reprocesos._cu = async function (metodo, path, cuerpo) {
      if (!(await enPortal())) return cuClickUp.call(this, metodo, path, cuerpo);
      await meta();
      if (/^list\//.test(path)) return { statuses: P.estados.map(e => ({ status: String(e.nombre).toLowerCase() })) };
      const m = /^task\/([^/?]+)/.exec(path);
      if (!m) throw new Error('Fuente PORTAL: esa consulta de ClickUp no existe aquí.');
      const id = decodeURIComponent(m[1]);
      if (metodo === 'GET') {
        if (fuente === 'abierto') {
          const o = ((await leerAbierto()).ops || []).find(x => String(x.id) === id);
          if (!o) throw new Error('La Bitácora no tiene esa OP.');
          return { status: { status: nombreEstado(o.estado).toLowerCase() }, list: { id: 'portal' } };
        }
        const r = await P.sb.from('items').select('estado').eq('id', id).maybeSingle();
        if (r.error || !r.data) throw new Error('El portal no tiene esa OP.');
        return { status: { status: nombreEstado(r.data.estado).toLowerCase() }, list: { id: 'portal' } };
      }
      if (metodo === 'PUT' && cuerpo && cuerpo.status) { await PlantaAPI.setStatus(id, cuerpo.status); return {}; }
      throw new Error('Fuente PORTAL: operación no soportada.');
    };
  }

  // ── "Fin instalación" de la tarjeta: antes solo vivía en la tabla de Instalación (ClickUp no tiene ese campo).
  //    Ahora es el campo FIN DE INSTALACIÓN del portal: se lee de ahí y se guarda ahí.
  //    (instalacion.js se carga después de este archivo, por eso se parcha al terminar de cargar la página)
  function parcharFin() {
    if (typeof Instalacion === 'undefined' || Instalacion._pfFin) return;
    Instalacion._pfFin = true;
    const filaOriginal = Instalacion._installRow;
    Instalacion._installRow = function (opId) {
      const row = filaOriginal.call(this, opId);
      const op = (this._ops || []).find(o => o.id === opId);
      if (!op || op.finInstalacion === undefined) return row;
      if (!row && !op.finInstalacion) return row;
      return Object.assign({ op_id: opId }, row || {}, { fecha_fin: op.finInstalacion || null });
    };
    const fechaOriginal = Instalacion._setFecha;
    Instalacion._setFecha = async function (opId, kind, iso) {
      if (kind === 'fin' && ((this._ops || []).find(o => o.id === opId) || {}).finInstalacion !== undefined) {
        // primero el portal: en ítems reales el modo prueba lo bloquea antes de guardar nada
        if (iso) {
          const [y, m, d] = iso.split('-').map(Number);
          await PlantaAPI.setField(opId, 'fin_de_instalacion', new Date(y, m - 1, d, 12).getTime());
        } else {
          await PlantaAPI.removeField(opId, 'fin_de_instalacion');
        }
        const op = (this._ops || []).find(o => o.id === opId);
        if (op) op.finInstalacion = iso || null;
      }
      return fechaOriginal.call(this, opId, kind, iso);
    };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', parcharFin); else parcharFin();

  // Si la app ya estaba refrescando, se espera a que termine y se vuelve a refrescar (si no, quedaría con datos viejos)
  const sincronizar = async () => {
    try { PlantaAPI.clearCache(); } catch (e) { /* nada */ }
    if (typeof App === 'undefined') return null;
    if (App._syncPromise) { try { await App._syncPromise; } catch (e) { /* nada */ } }
    return App._sync({ force: true });
  };

  // ── En vivo: cuando el motor de la Bitácora avisa de un cambio ("pv-cambio"), la app se vuelve a leer ──
  function lecturaViva() {
    clearTimeout(P.espera);
    const falta = Math.max(1200, 8000 - (Date.now() - (P.ultimaViva || 0)));
    P.espera = setTimeout(function intentar() {
      if (document.hidden) return;
      const a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { P.espera = setTimeout(intentar, 2500); return; }   // no se pisa lo que alguien escribe
      P.ultimaViva = Date.now();
      sincronizar();
    }, falta);
  }
  window.addEventListener('pv-cambio', () => { if (fuente === 'portal') lecturaViva(); });
  document.addEventListener('visibilitychange', () => {
    if (fuente && fuente !== 'clickup' && !document.hidden && Date.now() - (P.ultima || 0) > 20000) lecturaViva();
  });
  // Sin cuenta no llegan avisos en vivo: se vuelve a leer cada 90 s
  setInterval(() => { if (fuente === 'abierto' && !document.hidden) lecturaViva(); }, 90 * 1000);
  // Una página abierta desde antes del cambio se recarga sola cuando se prende "Sistema oficial"
  setInterval(async () => {
    if (fuente !== 'clickup' || document.hidden) return;
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    if (await esOficial()) location.reload();
  }, 3 * 60 * 1000);

})();
