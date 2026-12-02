// ─────────────────────────────────────────────────────────────
// js/instalacion.js — Bitácora de Instalación
//
// Coordinador de instalaciones: qué OPs ya están en empaque (listas
// para enviar a sitio) y cuáles están en instalación ahora mismo, con
// un log de eventos (inicio/pausa/cambio en sitio/reproceso/fin) y
// comentarios por OP — reemplaza la ficha Excel manual.
// ─────────────────────────────────────────────────────────────

const Instalacion = {
  _ops:           [],
  _dbData:        null,
  _fieldIds:      {},
  _instaladores:  [],
  _sub:           'instalacion',   // 'empaque' | 'instalacion' | 'rendimiento'
  _expanded:      new Set(),       // op ids showing the bitácora panel
  _draftTipo:     {},              // op_id → selected tipo in the compose form
  _draftTexto:    {},              // op_id → draft comment text
  _draftFoto:     {},              // op_id → uploaded photo URL, staged for the next Guardar
  _fotoUploading: {},              // op_id → true while a photo upload is in flight
  _editingEntry:  null,            // bitácora entry id being edited inline
  _editDraft:     { tipo: 'nota', texto: '' },
  _ganttOpen:     new Set(),       // project names showing the projected Gantt
  _searchQuery:   '',              // "En Instalación" search box value
  _DEFAULT_DIAS_ESTIMADOS: 2,
  _DEFAULT_DIAS_RETOQUES: 0,       // 0 = sin etapa de retoques en el cronograma, por defecto

  render({ installOps, ops, fieldIds, dbData }) {
    Reprocesos.refresh();   // mantiene al día el contador de reprocesos abiertos
    this._ops          = installOps || [];
    this._fieldIds      = fieldIds || {};
    // The dropdown is built from Supabase (dbData.instaladores), not
    // ClickUp — the ClickUp INSTALADORES field only has ~10 options and
    // its API can't add more. fieldIds.instaladorOpts (still from
    // ClickUp) is used separately, only to mirror a name back when it
    // happens to already exist as a ClickUp option.
    this._instaladores = (dbData?.instaladores || []).map(r => r.nombre);
    this._dbData        = dbData;
// OPs que regresaron a Pintura (p. ej. retoques) pero ya tienen historia de instalación siguen disponibles en "En Instalación".
const instIds = new Set([...(dbData?.asignaciones || []).filter(a => a.etapa === 'instalacion').map(a => a.op_id), ...(dbData?.bitacoraInstalacion || []).map(e => e.op_id), ...(dbData?.instalacionOps || []).map(r => r.op_id)]);
const haveIds = new Set(this._ops.map(o => o.id));
const backInPintura = (ops || []).filter(o => o.status === 'en pintura' && !haveIds.has(o.id) && (instIds.has(o.id) || (o.estatusInstalacion && normStr(o.estatusInstalacion) !== 'sin comenzar'))).map(o => ({ ...o, status: 'en instalacion', enPintura: true }));
// OPs con estado "reproceso" en ClickUp también se muestran en "En Instalación", marcadas como reproceso.
const enReproceso = (ops || []).filter(o => o.status === 'reproceso' && !haveIds.has(o.id)).map(o => ({ ...o, status: 'en instalacion', enReproceso: true }));
this._ops = [...this._ops, ...backInPintura, ...enReproceso];
    this._draw();
  },

  // ── Helpers ─────────────────────────────────────────────────

  _fmtShort(d) {
    if (!d) return '';
    const months = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
    return `${d.getDate()} ${months[d.getMonth()]}`;
  },

  // Date → 'YYYY-MM-DD' in local time (what <input type="date"> uses).
  _isoDate(d) {
    if (!d) return '';
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  },

  _instaladoresFor(opId) {
    return (this._dbData?.asignaciones || [])
      .filter(a => a.op_id === opId && a.etapa === 'instalacion')
      .map(a => a.persona);
  },

  _installRow(opId) {
    return (this._dbData?.instalacionOps || []).find(r => r.op_id === opId) || null;
  },

  _bitacoraFor(opId) {
    return (this._dbData?.bitacoraInstalacion || [])
      .filter(e => e.op_id === opId)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  },

  _groupByProject(ops) {
    const map = new Map();
    for (const op of ops) {
      const proj = op.project || '(Sin proyecto)';
      if (!map.has(proj)) map.set(proj, []);
      map.get(proj).push(op);
    }
    return map;
  },

  // ── Draw ─────────────────────────────────────────────────────

  _draw() {
    const wrap = el('instalacion-container');
    if (!wrap) return;
    wrap.innerHTML = `
      <div class="tab-wrap">
        <div class="asign-header-row">
          <h2 class="tab-title">🚚 Bitácora de Instalación</h2>
          <p class="tab-sub">OPs que ya salieron de fábrica: listas para enviar (empaque) y en instalación en sitio.</p>
        </div>
        <div class="cron-subtabs">
          <button class="cron-subtab ${this._sub === 'empaque' ? 'active' : ''}" data-sub="empaque">📦 Empaque (${this._ops.filter(o => o.status === 'empaque').length})</button>
          <button class="cron-subtab ${this._sub === 'instalacion' ? 'active' : ''}" data-sub="instalacion">🔧 En Instalación (${this._ops.filter(o => o.status === 'en instalacion').length})</button>
          <button class="cron-subtab ${this._sub === 'calendario' ? 'active' : ''}" data-sub="calendario">📅 Calendario</button>
          <button class="cron-subtab ${this._sub === 'reprocesos' ? 'active' : ''}" data-sub="reprocesos">⚠ Reprocesos (<span data-repro-count>${Reprocesos.openCount()}</span>)</button>
          <button class="cron-subtab ${this._sub === 'rendimiento' ? 'active' : ''}" data-sub="rendimiento">📊 Rendimiento</button>
          <button class="btn-primary btn-sm inst-nov-btn" style="margin-left:auto;align-self:center" title="Resumen de las actualizaciones más recientes de los proyectos">🔔 Actualizaciones</button>
        </div>
        <div class="cron-body" id="inst-body">
          ${this._sub === 'empaque' ? this._renderEmpaque()
            : this._sub === 'rendimiento' ? this._renderRendimiento()
            : this._sub === 'calendario' ? '<div id="inst-cal"></div>'
            : this._sub === 'reprocesos' ? '<div id="repro-wrap"></div>'
            : this._renderEnInstalacion()}
        </div>
      </div>
    `;

    wrap.querySelectorAll('.cron-subtab').forEach(btn => {
      btn.addEventListener('click', () => { this._sub = btn.dataset.sub; this._draw(); });
    });

    wrap.querySelector('.inst-nov-btn')?.addEventListener('click', () => Novedades.open());
    if (this._sub === 'calendario') this._mountCalendario(wrap);
    if (this._sub === 'reprocesos') Reprocesos.mount(el('repro-wrap'), { ops: [...this._ops, ...(App._data?.ops || [])] });

    this._bindEmpaque(wrap);
    this._bindInstalacion(wrap);
    this._bindSearch(wrap);
  },

  // ── Registro de cambios (alimenta el informe "🔔 Actualizaciones") ──
  // Guarda qué era antes y qué es ahora. Nunca bloquea la acción: si la
  // tabla cambios_instalacion todavía no existe, solo avisa en la consola.
  _log(opId, campo, anterior, nuevo, detalle = null) {
    const a = (anterior === undefined || anterior === null || anterior === '') ? null : String(anterior);
    const n = (nuevo    === undefined || nuevo    === null || nuevo    === '') ? null : String(nuevo);
    if (a === n) return;
    try {
      DB.addCambio({ op_id: opId, campo, anterior: a, nuevo: n, detalle })
        .catch(e => console.warn('[Instalacion] registro de cambio:', e.message));
    } catch (e) { console.warn('[Instalacion] registro de cambio:', e.message); }
  },

  // Registra los cambios de días / fechas de inicio con el efecto en la fecha de fin estimada.
  _logSchedule(op, rowBefore, saved, fields) {
    if (!op || !saved) return;
    const before = this._scheduleDates(op, rowBefore);
    const after  = this._scheduleDates(op, saved);
    // Fin de instalación: "sin tiempo" (sin fecha) se registra como vacío.
    const finIso = (row, dates) => (row?.fecha_fin_plan || (row?.dias_estimados ?? this._DEFAULT_DIAS_ESTIMADOS) > 0) ? this._isoDate(dates.finish) : null;
    const retIso = dates => dates.retFinish ? this._isoDate(dates.retFinish) : null;

    if (fields.fecha_inicio_plan !== undefined && this._isoDate(before.start) !== this._isoDate(after.start)) {
      this._log(op.id, 'fecha_inicio_plan', this._isoDate(before.start), this._isoDate(after.start));
    }
    if (fields.fecha_fin_plan !== undefined) {
      this._log(op.id, 'fecha_fin_plan', finIso(rowBefore, before), finIso(saved, after));
    }
    if (fields.fecha_inicio_retoques !== undefined && after.retFinish && this._isoDate(before.retStart) !== this._isoDate(after.retStart)) {
      this._log(op.id, 'fecha_inicio_retoques', this._isoDate(before.retStart), this._isoDate(after.retStart));
    }
    if (fields.fecha_fin_retoques !== undefined) {
      this._log(op.id, 'fecha_fin_retoques', retIso(before), retIso(after));
    }
  },

  // ── 📦 Empaque (ready to ship) ───────────────────────────────

  _renderEmpaque() {
    const ops = this._ops.filter(o => o.status === 'empaque');
    if (!ops.length) return '<div class="cron-empty">No hay OPs en empaque en este momento.</div>';

    const groups = this._groupByProject(ops);
    return [...groups.entries()].map(([project, projOps]) => `
      <div class="cron-block">
        <div class="cron-block-hdr">
          <span class="cron-hdr-name">${esc(project)}</span>
          <span class="cron-hdr-meta"><span class="cron-hdr-count">${projOps.length} OP${projOps.length !== 1 ? 's' : ''}</span></span>
        </div>
        <table class="cron-tbl">
          <thead><tr><th>No. OP</th><th>Descripción</th><th>Fecha empaque</th><th>Envío a sitio</th><th></th></tr></thead>
          <tbody>
            ${projOps.map(op => `
              <tr>
                <td data-label="No. OP">${op.noOp ? `<span class="cron-op-num">${esc(op.noOp)}</span>` : '<span class="cron-faint">—</span>'}</td>
                <td class="cron-name" data-label="Descripción">${esc(op.name)}</td>
                <td class="cron-fecha-lbl" data-label="Fecha empaque">${op.fechaEmpaque ? this._fmtShort(op.fechaEmpaque) : '<span class="cron-faint">—</span>'}</td>
                <td class="cron-fecha-lbl" data-label="Envío a sitio">${op.envioInstalacion ? this._fmtShort(op.envioInstalacion) : '<span class="cron-faint">—</span>'}</td>
                <td>${op.envioInstalacion ? '' : `<button class="btn-secondary btn-sm inst-btn-enviar" data-op="${esc(op.id)}">📤 Marcar enviada hoy</button>`}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `).join('');
  },

  // Same pattern as fábrica's Asignación search: filters by toggling
  // display, no full re-render — keeps focus/cursor in the box while typing.
  _bindSearch(wrap) {
    const input = wrap.querySelector('#inst-search');
    if (!input) return;
    const apply = () => {
      const q = input.value.toLowerCase().trim();
      this._searchQuery = input.value;
      wrap.querySelectorAll('.inst-op-card').forEach(card => {
        card.style.display = (!q || (card.dataset.search || '').includes(q)) ? '' : 'none';
      });
      wrap.querySelectorAll('.cron-block').forEach(block => {
        const cards = [...block.querySelectorAll('.inst-op-card')];
        if (!cards.length) return; // not an OP-card block (e.g. Empaque table) — leave alone
        block.style.display = cards.some(c => c.style.display !== 'none') ? '' : 'none';
      });
    };
    input.addEventListener('input', apply);
    if (this._searchQuery) apply();
  },

  _bindEmpaque(wrap) {
    wrap.querySelectorAll('.inst-btn-enviar').forEach(btn => {
      btn.addEventListener('click', async () => {
        const opId = btn.dataset.op;
        const op = this._ops.find(o => o.id === opId);
        if (!op || !this._fieldIds.envioInstalacion) return;
        btn.disabled = true; btn.textContent = '...';
        try {
          await PlantaAPI.setField(opId, this._fieldIds.envioInstalacion, Date.now());
          op.envioInstalacion = new Date();
          PlantaAPI.clearCache();
          this._draw();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.disabled = false; btn.textContent = '📤 Marcar enviada hoy';
        }
      });
    });
  },

  // ── 🔧 En instalación ─────────────────────────────────────────

  _renderEnInstalacion() {
    const ops = this._ops.filter(o => o.status === 'en instalacion' || o.status === 'completo');
    if (!ops.length) return '<div class="cron-empty">No hay OPs en instalación en este momento.</div>';

    const searchBar = `
      <div class="asign-search-wrap">
        <input type="search" id="inst-search" class="asign-search-input"
          placeholder="Buscar proyecto o número de OP..." value="${esc(this._searchQuery)}">
      </div>
    `;

    const groups = this._groupByProject(ops);
    groups.forEach(arr => arr.sort((a, b) => (a.status === 'completo') - (b.status === 'completo')));   // completas al final
    const blocks = [...groups.entries()].map(([project, projOps]) => `
      <div class="cron-block">
        <div class="cron-block-hdr">
          <span class="cron-hdr-name">${esc(project)}</span>
          <span class="cron-hdr-meta">
            <span class="cron-hdr-count">${projOps.length} OP${projOps.length !== 1 ? 's' : ''}${projOps.some(o => o.status === 'completo') ? ` · ${projOps.filter(o => o.status === 'completo').length} completa${projOps.filter(o => o.status === 'completo').length !== 1 ? 's' : ''}` : ''}</span>
            <button class="btn-secondary btn-sm inst-gantt-toggle" data-proj="${esc(project)}">📅 Cronograma</button>
            <button class="btn-secondary btn-sm inst-shift-btn" data-proj="${esc(project)}" title="Agregar tiempo a todo el cronograma de ${esc(project)} (se reparte entre las OPs)">⏳ Agregar tiempo</button>
            <button class="btn-secondary btn-sm inst-print-btn" data-proj="${esc(project)}" title="Imprimir resumen de instalación de ${esc(project)}">🖨 Imprimir</button>
            <button class="btn-secondary btn-sm inst-acta-btn" data-proj="${esc(project)}" title="Acta de entrega final de ${esc(project)}">📄 Acta de entrega</button>
          </span>
        </div>
        ${this._ganttOpen.has(project) ? this._ganttHtml(project, projOps) : ''}
        ${projOps.map(op => this._opCardHtml(op)).join('')}
      </div>
    `).join('');

    return searchBar + blocks;
  },

  // ── 📅 Calendario: instalación y retoques de cada OP en un mes ──
  // Usa las mismas fechas que el cronograma por proyecto. Las OPs que aún
  // no tienen fecha de inicio ni días fijados no se dibujan (se listan abajo).
  _calProgramada(op, row) {
    return !!(row?.fecha_inicio_plan || op.inicioInstalacion || (row && (row.dias_estimados != null || row.dias_retoques != null)));
  },

  _mountCalendario(wrap) {
    const root = wrap.querySelector('#inst-cal');
    if (!root || typeof Calendario === 'undefined') return;
    const PALETTE = ['#2e86c1', '#16a085', '#8e44ad', '#d35400', '#27ae60', '#c0392b', '#2c3e50', '#b7950b', '#7d3c98', '#117a65', '#a04000', '#1f618d'];
    const projColor = {};
    let pi = 0;
    const events = [];
    const sinProgramar = [];
    for (const op of this._ops.filter(o => o.status === 'en instalacion' || o.status === 'completo')) {
      const row = this._installRow(op.id);
      if (!this._calProgramada(op, row)) { if (op.status !== 'completo') sinProgramar.push(op); continue; }
      const proj = op.project || '(Sin proyecto)';
      if (!projColor[proj]) projColor[proj] = PALETTE[pi++ % PALETTE.length];
      const { start, finish, retStart, retFinish } = this._scheduleDates(op, row);
      const who  = this._instaladoresFor(op.id);
      const done = op.status === 'completo';
      const tag  = proj.split('/')[0].trim();   // solo el nombre del proyecto (lo que va antes del primer "/")
      const base = `${proj}\n${op.noOp ? op.noOp + ' · ' : ''}${op.name}${who.length ? '\n👷 ' + who.join(', ') : ''}${done ? '\n✔ Completada' : ''}${op.enReproceso ? '\n⚠ Reproceso' : ''}`;
      events.push({
        start, end: finish, tag, title: op.noOp || op.name, sub: op.noOp ? op.name : '',
        search: `${proj} ${who.join(' ')}`, color: projColor[proj], faded: done,
        tip: `${base}\nInstalación: ${this._fmtShort(start)} → ${this._fmtShort(finish)}`,
      });
      if (retFinish) events.push({
        start: retStart, end: retFinish, tag, title: `Retoques · ${op.noOp || op.name}`, sub: op.noOp ? op.name : '',
        search: `${proj} ${who.join(' ')} retoques`, color: projColor[proj], dashed: true, faded: done,
        tip: `${base}\nRetoques: ${this._fmtShort(retStart)} → ${this._fmtShort(retFinish)}`,
      });
    }
    const n = sinProgramar.length;
    Calendario.render(root, {
      key:    'instalacion',
      events,
      legend: Object.entries(projColor).map(([label, color]) => ({ color, label })),
      note:   (n ? `${n} OP${n !== 1 ? 's' : ''} en instalación sin programar (sin fecha de inicio ni días): ${sinProgramar.map(o => o.noOp || o.name).join(', ')}. ` : '')
            + 'Cada color es un proyecto. Las barras con borde punteado son retoques; las desvanecidas, OPs completadas.',
    });
  },

  // ── 📅 Cronograma proyectado (secuencial, tipo Gantt) ────────
  //
  // Cada OP se proyecta por separado: empieza en su fecha real de inicio
  // de instalación (u hoy, si todavía no tiene) y dura sus días estimados
  // hábiles. Si tiene días de Retoques, esa etapa va justo después.

  _addBusinessDays(date, days) {
    const d = new Date(date);
    let added = 0;
    while (added < days) {
      d.setDate(d.getDate() + 1);
      if (d.getDay() !== 0) added++;   // lun–sáb son hábiles; solo el domingo no
    }
    return d;
  },

  // Each OP is projected on its own: it starts on its real "inicio de
  // instalación" date, or today if it hasn't started yet, and ends after
  // its estimated business days (+ retoques). E.g. no inicio + 3 días
  // on Tue 6 oct → fin estimado Fri 9 oct.
  // Las fechas de inicio del cronograma son independientes de los días: una
  // vez fijadas (o la primera vez que se guardan días) quedan guardadas y
  // solo cambian si se cambian a mano.
  //
  // Inicio de la instalación:
  //   1. fecha de inicio guardada (fecha_inicio_plan)
  //   2. inicio real de instalación (ClickUp), si existe
  //   3. filas con días guardados antes de existir ese campo: la fecha en que se guardaron
  //   4. OPs sin días fijados todavía: hoy (aún sin programar)
  _planStart(op, row, today) {
    if (row?.fecha_inicio_plan) return this._parseIso(row.fecha_inicio_plan);
    if (op.inicioInstalacion) return new Date(op.inicioInstalacion);
    if (row && (row.dias_estimados != null || row.dias_retoques != null) && row.updated_at) {
      const u = new Date(row.updated_at);
      return new Date(u.getFullYear(), u.getMonth(), u.getDate(), 12);
    }
    return new Date(today);
  },

  // Inicio de retoques: la fecha guardada; si no hay, al terminar la instalación.
  _retoquesStart(row, finish) {
    return row?.fecha_inicio_retoques ? this._parseIso(row.fecha_inicio_retoques) : new Date(finish);
  },

  _parseIso(s) {
    const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d, 12);
  },

  // Fechas vigentes de una OP (las mismas que usa el cronograma).
  //
  // El cronograma ahora se maneja con FECHAS (inicio y fin de instalación,
  // inicio y fin de retoques). El fin sale de fecha_fin_plan / fecha_fin_retoques;
  // las filas guardadas antes solo tienen días y de ahí se calcula el fin.
  _scheduleDates(op, row) {
    const start  = this._planStart(op, row, new Date()); start.setHours(12, 0, 0, 0);
    const finish = row?.fecha_fin_plan
      ? this._parseIso(row.fecha_fin_plan)
      : this._addBusinessDays(start, row?.dias_estimados ?? this._DEFAULT_DIAS_ESTIMADOS);
    const retStart = this._retoquesStart(row, finish);
    const diasRet  = row?.dias_retoques ?? this._DEFAULT_DIAS_RETOQUES;
    const retFinish = row?.fecha_fin_retoques
      ? this._parseIso(row.fecha_fin_retoques)
      : (diasRet > 0 ? this._addBusinessDays(retStart, diasRet) : null);
    return { start, finish, retStart, retFinish };
  },

  // Días hábiles (lun–sáb) entre dos fechas: cuenta desde el día siguiente a "a" hasta "b" inclusive.
  // Se sigue guardando en dias_estimados / dias_retoques para que lo anterior (y los informes) lo lean igual.
  _bizDaysBetween(a, b) {
    const d = new Date(a); d.setHours(12, 0, 0, 0);
    const e = new Date(b); e.setHours(12, 0, 0, 0);
    let n = 0;
    while (d < e) {
      d.setDate(d.getDate() + 1);
      if (d.getDay() !== 0) n++;
    }
    return n;
  },

  // Guarda fechas del cronograma. Las fechas quedan fijas: al guardar por
  // primera vez se guardan también las vigentes (inicio y fin de instalación,
  // inicio y fin de retoques) para que nada se corra solo. Por compatibilidad
  // también se guardan los días hábiles equivalentes. Si las columnas nuevas
  // aún no existen en Supabase guarda los días igual y avisa una vez.
  async _saveSchedule(opId, fields) {
    const op  = this._ops.find(o => o.id === opId);
    const row = this._installRow(opId);
    const payload = { op_id: opId, ...fields };
    const auto = [];
    if (op) {
      const cur = this._scheduleDates(op, row);
      const iso = d => this._isoDate(d);

      // Inicio
      if (payload.fecha_inicio_plan === undefined && !row?.fecha_inicio_plan) {
        payload.fecha_inicio_plan = iso(cur.start); auto.push('fecha_inicio_plan');
      }
      const S = this._parseIso(payload.fecha_inicio_plan || iso(cur.start));

      // Fin de instalación (sin fecha = sin tiempo estipulado)
      const sinTiempo = !row?.fecha_fin_plan && (row?.dias_estimados ?? this._DEFAULT_DIAS_ESTIMADOS) === 0;
      const finEnviado = payload.fecha_fin_plan;           // undefined = el usuario no lo tocó
      let F;
      if (finEnviado !== undefined) F = finEnviado ? this._parseIso(finEnviado) : null;
      else F = sinTiempo ? null : cur.finish;
      if (F && F < S) F = new Date(S);                      // el fin no puede ser antes del inicio
      if (F) {
        if (finEnviado === undefined && !row?.fecha_fin_plan) auto.push('fecha_fin_plan');
        payload.fecha_fin_plan  = iso(F);
        payload.dias_estimados  = this._bizDaysBetween(S, F);
      } else if (finEnviado !== undefined) {
        payload.fecha_fin_plan = null;
        payload.dias_estimados = 0;
      }

      // Retoques
      const tieneRet  = !!row?.fecha_fin_retoques || (row?.dias_retoques ?? this._DEFAULT_DIAS_RETOQUES) > 0;
      const retEnviado = payload.fecha_fin_retoques;
      const retActiva = retEnviado !== undefined ? !!retEnviado : tieneRet;
      if (retActiva) {
        const RS = payload.fecha_inicio_retoques ? this._parseIso(payload.fecha_inicio_retoques)
                 : (tieneRet ? cur.retStart : (F ? new Date(F) : new Date(cur.finish)));
        let RF = retEnviado ? this._parseIso(retEnviado) : (tieneRet && cur.retFinish ? cur.retFinish : new Date(RS));
        if (RF < RS) RF = new Date(RS);
        if (payload.fecha_inicio_retoques === undefined && !row?.fecha_inicio_retoques) {
          payload.fecha_inicio_retoques = iso(RS); auto.push('fecha_inicio_retoques');
        }
        if (retEnviado === undefined && !row?.fecha_fin_retoques) auto.push('fecha_fin_retoques');
        payload.fecha_fin_retoques = iso(RF);
        payload.dias_retoques      = this._bizDaysBetween(RS, RF);
      } else if (retEnviado !== undefined) {
        payload.fecha_fin_retoques = null;
        payload.dias_retoques      = 0;
      }
    }
    let saved;
    try {
      saved = await DB.upsertInstalacionOp(payload);
    } catch (e) {
      const nuevas = ['fecha_fin_plan', 'fecha_fin_retoques'];
      if (!auto.length && !nuevas.some(k => payload[k] !== undefined)) throw e;
      auto.forEach(k => delete payload[k]);
      nuevas.forEach(k => delete payload[k]);
      if (!this._warnedCols) {
        this._warnedCols = true;
        alert('Se guardó con días hábiles aproximados, pero para que las fechas de fin del cronograma queden exactas falta crear las columnas fecha_fin_plan y fecha_fin_retoques en Supabase (SQL pendiente).');
      }
      saved = await DB.upsertInstalacionOp(payload);
    }
    this._logSchedule(op, row, saved, fields);
    return saved;
  },

  // ── ⏳ Agregar tiempo a todo el cronograma de un proyecto ─────
  // Las completas y las "sin tiempo" no se tocan. N negativo = quitar tiempo.

  // Agregar tiempo al cronograma: el inicio del proyecto (la primera fecha de
  // inicio) NO se mueve; los n días extra se reparten entre todas las OPs
  // alargando cada una en proporción a su duración (y corriendo las que
  // vienen después). El fin del proyecto queda exactamente n días más tarde.
  // El tiempo extra se reparte solo sobre los días que tienen trabajo
  // programado: los huecos que ya existían entre OPs se conservan tal cual
  // (y las OPs que se tocaban siguen tocándose), sin crear huecos nuevos.
  _planShift(projOps, n, calendario) {
    const { items: todos } = this._projectedSchedule(projOps);
    const items = todos.filter(it => !it.sinTiempo);
    if (!items.length) return [];
    const dia = d => { const x = new Date(d); x.setHours(12, 0, 0, 0); return x; };
    const P0 = dia(new Date(Math.min(...items.map(it => it.start))));
    const fin = it => it.retoquesFinish || it.finish;
    const P1 = dia(new Date(Math.max(...items.map(fin))));
    const idx = d => calendario ? Math.round((dia(d) - P0) / 86400000) : this._bizDaysBetween(P0, d);
    const T = idx(P1);
    if (T <= 0) return [];
    // Días (unidades) con trabajo: la unidad u cubre el tramo (u-1, u].
    const cubierta = new Array(T + 1).fill(false);
    const marcar = (a, b) => { for (let u = idx(a) + 1; u <= idx(b); u++) if (u >= 1 && u <= T) cubierta[u] = true; };
    items.forEach(it => { marcar(it.start, it.finish); if (it.retoquesFinish) marcar(it.retoquesStart, it.retoquesFinish); });
    const acum = new Array(T + 1).fill(0);
    for (let u = 1; u <= T; u++) acum[u] = acum[u - 1] + (cubierta[u] ? 1 : 0);
    const Tcub = acum[T];
    if (Tcub <= 0 || Tcub + n < 1) return [];
    const mapa = d => {
      const i = Math.min(Math.max(idx(d), 0), T);
      const extra = Math.round(n * acum[i] / Tcub);
      if (extra === 0) return dia(d);
      const j = i + extra;
      if (calendario) { const r = new Date(P0); r.setDate(r.getDate() + j); return r; }
      return this._addBusinessDays(P0, j);
    };
    // Tramos (instalación y retoques de cada OP) con sus fechas nuevas.
    const segs = [];
    items.forEach(it => {
      segs.push({ it, k: 'i', s: it.start, f: it.finish });
      if (it.retoquesFinish) segs.push({ it, k: 'r', s: it.retoquesStart, f: it.retoquesFinish });
    });
    segs.forEach(g => { g.si = idx(g.s); g.fi = idx(g.f); g.ns = mapa(g.s); g.nf = mapa(g.f); });
    // Los tramos encadenados (uno empieza el mismo día que termina otro, o al
    // día siguiente) se quedan encadenados igual: el inicio se pega al fin del
    // anterior con el mismo hueco que tenían.
    const avanzar = (d, u) => {
      if (!u) return dia(d);
      if (calendario) { const r = new Date(d); r.setDate(r.getDate() + u); return r; }
      return this._addBusinessDays(d, u);
    };
    const orden = [...segs].sort((a, b) => a.si - b.si || a.fi - b.fi);
    orden.forEach((B, pos) => {
      let A = null;
      for (let q = 0; q < pos; q++) {
        const C = orden[q], g = B.si - C.fi;
        if (g >= 0 && g <= (calendario ? 2 : 1) && (!A || C.fi >= A.fi)) A = C;
      }
      if (!A) return;
      B.ns = avanzar(A.nf, B.si - A.fi);
      if (B.nf < B.ns) B.nf = new Date(B.ns);
    });
    const dd = (it, k) => segs.find(g => g.it === it && g.k === k);
    return items.map(it => {
      const row = this._installRow(it.op.id);
      const I = dd(it, 'i'), R = dd(it, 'r');
      const iso = d => this._isoDate(d);
      const fields = { fecha_inicio_plan: iso(I.ns) };
      if (row?.fecha_fin_plan || (row?.dias_estimados ?? this._DEFAULT_DIAS_ESTIMADOS) > 0) fields.fecha_fin_plan = iso(I.nf);
      if (R) {
        fields.fecha_inicio_retoques = iso(R.ns);
        fields.fecha_fin_retoques    = iso(R.nf);
      }
      return { op: it.op, fields, newStart: this._parseIso(fields.fecha_inicio_plan), newEnd: this._parseIso(fields.fecha_fin_retoques || fields.fecha_fin_plan || fields.fecha_inicio_plan), oldStart: it.start, oldEnd: it.retoquesFinish || it.finish };
    });
  },

  _abrirMoverTodo(proj) {
    const projOps = this._ops.filter(o => (o.project || '(Sin proyecto)') === proj && (o.status === 'en instalacion' || o.status === 'completo'));
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.innerHTML = `
      <div class="modal-card modal-sm">
        <div class="modal-hdr"><span class="modal-title">⏳ Agregar tiempo al cronograma</span><button class="modal-close" data-m="x">✕</button></div>
        <div class="modal-body">
          <div class="cfg-hint">${esc(proj)} — el inicio no cambia: los días extra se reparten entre todas las OPs con tiempo estipulado, alargando cada una (instalación y retoques). Las completas no se tocan.</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">
            ${[3, 5, 7, 10, 14].map(n => `<button class="btn-secondary btn-sm" data-m="chip" data-n="${n}">+${n} días</button>`).join('')}
          </div>
          <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px">
            <input type="number" class="field-input" id="mv-n" value="5" step="1" style="max-width:90px">
            <select class="field-input" id="mv-unit" style="max-width:190px">
              <option value="h">días hábiles (lun–sáb)</option>
              <option value="c">días calendario</option>
            </select>
          </div>
          <div class="cfg-hint">Son los días extra del proyecto completo. Número negativo = quitar tiempo.</div>
          <div id="mv-prev" style="font-size:13px;margin:10px 0 14px"></div>
          <div class="modal-actions">
            <button class="btn-secondary" data-m="x">Cancelar</button>
            <button class="btn-primary" data-m="ok" id="mv-ok">Agregar tiempo</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(ov);
    const $ = s => ov.querySelector(s);
    const cerrar = () => ov.remove();
    const leer = () => ({ n: parseInt($('#mv-n').value, 10) || 0, cal: $('#mv-unit').value === 'c' });
    const preview = () => {
      const { n, cal } = leer();
      const plan = n ? this._planShift(projOps, n, cal) : [];
      const ok = $('#mv-ok');
      if (!plan.length) {
        $('#mv-prev').textContent = n ? 'No hay OPs con tiempo estipulado para ajustar (o el recorte es mayor que el cronograma).' : 'Escribe cuántos días.';
        ok.disabled = true; return;
      }
      const minOld = new Date(Math.min(...plan.map(p => p.oldStart)));
      const maxOld = new Date(Math.max(...plan.map(p => p.oldEnd))),   maxNew = new Date(Math.max(...plan.map(p => p.newEnd)));
      $('#mv-prev').innerHTML = `Se ${n > 0 ? 'agregarán' : 'quitarán'} <b>${Math.abs(n)} día${Math.abs(n) !== 1 ? 's' : ''}</b> repartidos entre <b>${plan.length} OP${plan.length !== 1 ? 's' : ''}</b>.<br>
        Inicio: ${this._fmtShort(minOld)} (no cambia)<br>Fin: ${this._fmtShort(maxOld)} → <b>${this._fmtShort(maxNew)}</b>`;
      ok.disabled = false;
    };
    ov.addEventListener('click', e => { if (e.target === ov) cerrar(); });
    ov.querySelectorAll('[data-m="x"]').forEach(b => b.addEventListener('click', cerrar));
    ov.querySelectorAll('[data-m="chip"]').forEach(b => b.addEventListener('click', () => { $('#mv-n').value = b.dataset.n; preview(); }));
    $('#mv-n').addEventListener('input', preview);
    $('#mv-unit').addEventListener('change', preview);
    $('#mv-ok').addEventListener('click', async () => {
      const { n, cal } = leer();
      const plan = n ? this._planShift(projOps, n, cal) : [];
      if (!plan.length) return;
      const ok = $('#mv-ok'); ok.disabled = true; ok.textContent = 'Guardando…';
      let fallos = 0;
      for (const p of plan) {
        try {
          const saved = await this._saveSchedule(p.op.id, p.fields);
          this._upsertLocalInstalacionOp(saved);
        } catch (e) { fallos++; console.warn('[Instalacion] mover todo:', p.op.id, e.message); }
      }
      cerrar();
      this._draw();
      if (fallos) alert(`No se pudieron ajustar ${fallos} de ${plan.length} OPs. Revisa la conexión y vuelve a intentarlo.`);
    });
    preview();
  },

  // ── 🖱 Arrastrar barras del cronograma ───────────────────────
  // Cuerpo de la barra = mover (inicio y fin juntos, misma duración);
  // borde izquierdo = cambiar el inicio; borde derecho = cambiar el fin.
  // Se mueve de a días completos y nunca cae en domingo. Es otra forma de
  // editar lo mismo que el detalle de la OP (queda guardado y registrado igual).

  // Fechas nuevas al arrastrar d días (calendario) en el modo 'move' | 'l' | 'r'.
  _dragDates(mode, s, f, d) {
    const add = (x, n) => { const r = new Date(x); r.setDate(r.getDate() + n); return r; };
    const sinDomingo = x => { if (x.getDay() === 0) x.setDate(x.getDate() + (d < 0 ? -1 : 1)); return x; };
    let ns = new Date(s), nf = new Date(f);
    if (mode === 'move') {
      ns = sinDomingo(add(s, d));
      const n = this._bizDaysBetween(s, f);
      nf = n ? this._addBusinessDays(ns, n) : new Date(ns);
    } else if (mode === 'l') {
      ns = sinDomingo(add(s, d));
      if (ns > f) ns = new Date(f);
    } else {
      nf = sinDomingo(add(f, d));
      if (nf < s) nf = new Date(s);
    }
    return { ns, nf };
  },

  // Campos a guardar al soltar la barra. Si es la barra de instalación y los
  // retoques venían pegados a su fin, los retoques se corren con ella.
  _dragFields(op, kind, mode, s0, f0, ns, nf) {
    const iso = d => this._isoDate(d);
    const fields = {};
    if (kind === 'i') {
      if (mode !== 'r') fields.fecha_inicio_plan = iso(ns);
      if (mode !== 'l') fields.fecha_fin_plan = iso(nf);
      if (mode !== 'l') {
        const sc = this._scheduleDates(op, this._installRow(op.id));
        if (sc.retFinish && sc.retStart >= f0) {
          const gap = this._bizDaysBetween(f0, sc.retStart);
          if (gap <= 1) {
            const dur = this._bizDaysBetween(sc.retStart, sc.retFinish);
            const rs  = gap ? this._addBusinessDays(nf, gap) : new Date(nf);
            fields.fecha_inicio_retoques = iso(rs);
            fields.fecha_fin_retoques    = iso(dur ? this._addBusinessDays(rs, dur) : rs);
          }
        }
      }
    } else {
      if (mode !== 'r') fields.fecha_inicio_retoques = iso(ns);
      if (mode !== 'l') fields.fecha_fin_retoques = iso(nf);
    }
    return fields;
  },

  // Redibuja conservando el scroll de la página y de cada cronograma.
  _drawKeep() {
    const pos = {};
    document.querySelectorAll('.inst-gantt-scroll').forEach(e => { pos[e.dataset.proj] = e.scrollLeft; });
    const y = window.scrollY;
    this._draw();
    document.querySelectorAll('.inst-gantt-scroll').forEach(e => { if (pos[e.dataset.proj] != null) e.scrollLeft = pos[e.dataset.proj]; });
    window.scrollTo(window.scrollX, y);
  },

  _bindGanttDrag(wrap) {
    wrap.querySelectorAll('.gnt-g').forEach(g => {
      const svg  = g.ownerSVGElement;
      const px   = +svg.dataset.px, lw = +svg.dataset.lw, rs = this._parseIso(svg.dataset.rs);
      const xFor = d => lw + daysBetween(rs, d) * px;
      const rect = g.querySelector('.gnt-bar'), lbl = g.querySelector('.gnt-end');
      const hl = g.querySelector('[data-edge="l"]'), hr = g.querySelector('[data-edge="r"]');
      const hw = +g.dataset.hw;
      const s0 = this._parseIso(g.dataset.s), f0 = this._parseIso(g.dataset.f);
      const txt0 = lbl.textContent;

      const paint = (mode, d) => {
        const { ns, nf } = this._dragDates(mode, s0, f0, d);
        const x1 = xFor(ns), w = Math.max(px * 0.6, xFor(nf) - x1);
        rect.setAttribute('x', x1); rect.setAttribute('width', w);
        hl.setAttribute('x', x1); hr.setAttribute('x', x1 + w - hw);
        lbl.setAttribute('x', x1 + w + 6);
        lbl.textContent = d ? `${this._fmtShort(ns)} → ${this._fmtShort(nf)}` : txt0;
      };

      g.querySelectorAll('.gnt-bar, .gnt-h').forEach(t => {
        t.addEventListener('pointerdown', e => {
          if (e.button) return;
          e.preventDefault();
          const mode = t.dataset.edge || 'move';
          const x0 = e.clientX;
          let d = 0, moved = false, busy = false;
          t.setPointerCapture(e.pointerId);
          if (mode === 'move') rect.style.cursor = 'grabbing';

          const onMove = ev => {
            if (!moved && Math.abs(ev.clientX - x0) < 3) return;
            moved = true;
            const nd = Math.round((ev.clientX - x0) / px);
            if (nd !== d) { d = nd; paint(mode, d); }
          };
          const fin = async ev => {
            t.removeEventListener('pointermove', onMove);
            t.removeEventListener('pointerup', fin);
            t.removeEventListener('pointercancel', cancel);
            rect.style.cursor = 'grab';
            if (busy || !moved || d === 0) { paint(mode, 0); return; }
            busy = true;
            const op = this._ops.find(o => o.id === g.dataset.op);
            const { ns, nf } = this._dragDates(mode, s0, f0, d);
            try {
              const saved = await this._saveSchedule(op.id, this._dragFields(op, g.dataset.k, mode, s0, f0, ns, nf));
              this._upsertLocalInstalacionOp(saved);
            } catch (err) { alert('No se pudo guardar el cambio del cronograma: ' + err.message); }
            this._drawKeep();
          };
          const cancel = () => {
            t.removeEventListener('pointermove', onMove);
            t.removeEventListener('pointerup', fin);
            t.removeEventListener('pointercancel', cancel);
            rect.style.cursor = 'grab';
            paint(mode, 0);
          };
          t.addEventListener('pointermove', onMove);
          t.addEventListener('pointerup', fin);
          t.addEventListener('pointercancel', cancel);
        });
      });
    });
  },

  _projectedSchedule(projOps) {
    const today = new Date(); today.setHours(12, 0, 0, 0);
    const items = [];
    const done  = [];   // OPs ya completas: no llevan línea de tiempo
    let lastFinish = today;
    for (const op of projOps) {
      if (op.status === 'completo') { done.push(op); continue; }
      const row = this._installRow(op.id);
      const { start, finish, retStart, retFinish } = this._scheduleDates(op, row);

      const retoquesStart  = retFinish ? retStart : null;
      const retoquesFinish = retFinish || null;
      const dias           = this._bizDaysBetween(start, finish);
      const diasRetoques   = retFinish ? this._bizDaysBetween(retStart, retFinish) : 0;
      // Sin fecha de fin (ni días) ni retoques = sin tiempo estipulado: sale el nombre, sin barra.
      const sinTiempo = !row?.fecha_fin_plan && (row?.dias_estimados ?? this._DEFAULT_DIAS_ESTIMADOS) === 0 && !retoquesFinish;

      const end = retoquesFinish || finish;
      if (end > lastFinish) lastFinish = end;
      items.push({ op, start, finish, dias, diasRetoques, retoquesStart, retoquesFinish, sinTiempo });
    }
    // Gantt rows and the report read top-to-bottom by start date.
    items.sort((a, b) => a.start - b.start);
    return { items, done, lastFinish };
  },

  // Flattens each OP's install segment (and, when it has retoques days
  // set, its separate retoques segment right after) into one ordered list
  // of bars — this is what actually gets drawn, one row per segment.
  _ganttBars(items, done = []) {
    const bars = [];
    for (const it of items) {
      const label = `${it.op.noOp ? it.op.noOp + ' — ' : ''}${it.op.name}`;
      if (it.sinTiempo) {   // sin fecha de fin = sin tiempo estipulado: sale el nombre, sin barra
        bars.push({ noBar: true, label, title: it.op.name });
        continue;
      }
      bars.push({
        start: it.start, finish: it.finish, dias: it.dias,
        label, title: it.op.name, color: '#3b82f6', opId: it.op.id, kind: 'i',
      });
      if (it.diasRetoques > 0) {
        bars.push({
          opId: it.op.id, kind: 'r',
          start: it.retoquesStart, finish: it.retoquesFinish, dias: it.diasRetoques,
          label: `↳ Retoques — ${it.op.noOp || it.op.name}`,
          title: `${it.op.name} (Retoques)`,
          color: ESTATUS_INSTALACION_COLORS['RETOQUES'], italic: true,
        });
      }
    }
    for (const op of done) {
      bars.push({ done: true, label: `${op.noOp ? op.noOp + ' — ' : ''}${op.name}`, title: op.name });
    }
    return bars;
  },

  // opts.print: versión para el informe impreso — se ajusta al ancho de la
  // hoja (viewBox, sin scroll) para que el cronograma completo quepa en una página.
  _ganttHtml(project, projOps, opts = {}) {
    const { items, done, lastFinish } = this._projectedSchedule(projOps);
    if (!items.length && !done.length) return '';

    const bars_spec = this._ganttBars(items, done);
    if (!bars_spec.length) return '';

    const rangeStart = items.length ? items[0].start : (() => { const t = new Date(); t.setHours(12, 0, 0, 0); return t; })();
    const totalDays  = Math.max(1, daysBetween(rangeStart, lastFinish));
    const labelW     = 260;
    const doneW      = 120;
    const pxPerDay   = opts.print ? Math.min(26, Math.max(9, (760 - labelW - 20) / totalDays)) : 26;
    const chartW     = Math.max(totalDays * pxPerDay, done.length ? doneW + 10 : 0);
    const rowH       = 28;
    const rows       = bars_spec.length;
    const svgH       = rows * rowH + 30;
    const svgW       = labelW + chartW + 20;

    const xFor = d => labelW + daysBetween(rangeStart, d) * pxPerDay;
    const today = new Date(); today.setHours(0,0,0,0);

    let bars = '';
    // Weekend shading
    for (let i = 0; i <= totalDays; i++) {
      const d = new Date(rangeStart); d.setDate(d.getDate() + i);
      if (d.getDay() === 0) {
        bars += `<rect x="${xFor(d)}" y="20" width="${pxPerDay}" height="${rows*rowH}" fill="#00000006"/>`;
      }
    }
    // Month/day axis ticks (every 7 days)
    for (let i = 0; i <= totalDays; i += 7) {
      const d = new Date(rangeStart); d.setDate(d.getDate() + i);
      bars += `<text x="${xFor(d)+2}" y="14" font-size="10" fill="#9b9490">${this._fmtShort(d)}</text>`;
      bars += `<line x1="${xFor(d)}" y1="18" x2="${xFor(d)}" y2="${svgH}" stroke="#ece8e2" stroke-width="1"/>`;
    }
    // Today marker
    if (today >= rangeStart && today <= lastFinish) {
      bars += `<line x1="${xFor(today)}" y1="18" x2="${xFor(today)}" y2="${svgH}" stroke="#c41c1c" stroke-width="1.5" stroke-dasharray="3,2"/>`;
    }

    bars_spec.forEach((b, i) => {
      const y  = 26 + i * rowH;
      if (b.done) {
        const dl = b.label.length > 42 ? b.label.slice(0,41)+'…' : b.label;
        bars += `
          <text x="4" y="${y + rowH/2 + 4}" font-size="11" fill="#3a352f">${esc(dl)}</text>
          <rect x="${labelW + 4}" y="${y+4}" width="${doneW}" height="${rowH-10}" rx="3" fill="#16a34a">
            <title>${esc(b.title)}: OP completa</title>
          </rect>
          <text x="${labelW + 4 + doneW/2}" y="${y + rowH/2 + 4}" font-size="10.5" font-weight="700" fill="#ffffff" text-anchor="middle">✔ OP completa</text>
        `;
        return;
      }
      if (b.noBar) {
        const nl = b.label.length > 42 ? b.label.slice(0,41)+'…' : b.label;
        bars += `<text x="4" y="${y + rowH/2 + 4}" font-size="11" fill="#3a352f">${esc(nl)}</text>`;
        return;
      }
      const x1 = xFor(b.start), x2 = xFor(b.finish);
      const w  = Math.max(pxPerDay * 0.6, x2 - x1);   // mismo día de inicio y fin: barra corta, no un punto
      const lbl = b.label.length > 42 ? b.label.slice(0,41)+'…' : b.label;
      // En pantalla (no en la impresión) las barras se arrastran: el cuerpo mueve
      // toda la barra, y los bordes izquierdo / derecho cambian el inicio / el fin.
      const drag = !opts.print && b.opId;
      const hw   = Math.min(7, w / 3);
      const hy   = y + 4, hh = rowH - 10;
      bars += `
        <text x="4" y="${y + rowH/2 + 4}" font-size="11" fill="#3a352f"${b.italic ? ' font-style="italic"' : ''}>${esc(lbl)}</text>
        <g${drag ? ` class="gnt-g" data-op="${esc(b.opId)}" data-k="${b.kind}" data-s="${this._isoDate(b.start)}" data-f="${this._isoDate(b.finish)}" data-hw="${hw}"` : ''}>
          <rect${drag ? ' class="gnt-bar" style="cursor:grab;touch-action:none"' : ''} x="${x1}" y="${hy}" width="${w}" height="${hh}" rx="3" fill="${b.color}" opacity="0.85">
            <title>${esc(b.title)}: ${this._fmtShort(b.start)} → ${this._fmtShort(b.finish)}${drag ? ' — arrastra para mover; los bordes cambian inicio / fin' : ''}</title>
          </rect>
          ${drag ? `<rect class="gnt-h" data-edge="l" x="${x1}" y="${hy}" width="${hw}" height="${hh}" fill="transparent" style="cursor:ew-resize;touch-action:none"/>
          <rect class="gnt-h" data-edge="r" x="${x1 + w - hw}" y="${hy}" width="${hw}" height="${hh}" fill="transparent" style="cursor:ew-resize;touch-action:none"/>` : ''}
          <text${drag ? ' class="gnt-end"' : ''} x="${x1 + w + 6}" y="${y + rowH/2 + 4}" font-size="9.5" fill="#9b9490" style="pointer-events:none">${this._fmtShort(b.finish)}</text>
        </g>
      `;
    });

    if (opts.print) {
      return `<div class="inst-gantt"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="100%" style="display:block;max-height:8.6in">${bars}</svg></div>`;
    }

    const svg = `<svg class="gnt-svg" data-px="${pxPerDay}" data-lw="${labelW}" data-rs="${this._isoDate(rangeStart)}" width="${svgW}" height="${svgH}" style="display:block;overflow:visible;user-select:none">${bars}</svg>`;

    return `
      <div class="inst-gantt">
        <div class="inst-gantt-scroll" data-proj="${esc(project)}" style="overflow-x:auto;padding-bottom:6px">${svg}</div>
      </div>
    `;
  },

  // ── 🖨 Informe semanal por proyecto ───────────────────────────
  // Resumen imprimible para mandar al cliente/jefatura: estado de cada OP,
  // el cronograma proyectado (misma barra que se ve en pantalla) y qué se
  // trabajó realmente en los últimos 7 días según la bitácora.
  // OP en "pendiente por obra" (estado de la OP o estatus de instalación): no sale en la impresión.
  _pendientePorObra(op) {
    return [op?.status, op?.statusRaw, op?.estatusInstalacion].some(s => normStr(s || '').includes('pendiente por obra'));
  },

  _printProyecto(projName, projOps) {
    projOps = projOps.filter(o => !this._pendientePorObra(o));   // tabla, cronograma y conteo del informe
    const today   = new Date();
    const months  = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
    const todayFmt = `${today.getDate()} de ${months[today.getMonth()]} de ${today.getFullYear()}`;

    const { items } = this._projectedSchedule(projOps);
    const byOpId = Object.fromEntries(items.map(it => [it.op.id, it]));

    const sorted = [...projOps].sort((a, b) => {
      const ia = byOpId[a.id], ib = byOpId[b.id];
      if (!ia && !ib) return 0;
      if (!ia) return 1;
      if (!ib) return -1;
      return ia.start - ib.start;
    });

    const opRows = sorted.map((op, idx) => {
      const it          = byOpId[op.id];
      const row         = this._installRow(op.id);
      const installers  = this._instaladoresFor(op.id).join(', ') || '—';
      const isDone      = op.status === 'completo';
      const estatus     = isDone ? 'COMPLETADO' : (op.estatusInstalacion || 'SIN COMENZAR');
      const fechaFinReal = row?.fecha_fin ? this._fmtShort(new Date(row.fecha_fin + 'T12:00:00')) : '—';
      const fechaFinEst  = it ? this._fmtShort(it.finish) : '—';
      const fechaFinRet  = it?.retoquesFinish ? this._fmtShort(it.retoquesFinish) : '—';
      const inicioTxt    = it ? this._fmtShort(it.start) : '—';
      return `<tr>
        <td class="td-num">${idx + 1}</td>
        <td class="td-op">${esc(op.noOp || '—')}</td>
        <td class="td-desc">${esc(op.name)}</td>
        <td class="td-est${isDone ? ' done' : ''}">${esc(estatus)}</td>
        <td class="td-pct">${isDone ? '100%' : row?.porcentaje != null ? row.porcentaje + '%' : '—'}</td>
        <td class="td-inst">${esc(installers)}</td>
        <td class="td-date">${inicioTxt}</td>
        <td class="td-date">${fechaFinEst}</td>
        <td class="td-date">${fechaFinRet}</td>
        <td class="td-date">${fechaFinReal}</td>
      </tr>`;
    }).join('');

    // Actividad real de la última semana, tomada de la bitácora — esto es
    // lo que responde "qué OPs se trabajaron" en el informe.
    const opIds  = new Set(projOps.map(o => o.id));
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 7);
    const recent = (this._dbData?.bitacoraInstalacion || [])
      .filter(e => opIds.has(e.op_id) && new Date(e.created_at) >= cutoff)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const opLabelById = Object.fromEntries(projOps.map(o => [o.id, `${o.noOp ? o.noOp + ' — ' : ''}${o.name}`]));

    const activityRows = recent.map(e => `<tr>
      <td class="td-date">${new Date(e.created_at).toLocaleDateString('es-MX', { day: '2-digit', month: 'short' })}</td>
      <td class="td-op">${esc(opLabelById[e.op_id] || '')}</td>
      <td class="td-tipo">${this._tipoIcon(e.tipo)}</td>
      <td class="td-texto">${esc(e.texto || '')}${e.foto_url ? `<div class="act-foto"><img src="${esc(e.foto_url)}" alt="Foto"></div>` : ''}</td>
    </tr>`).join('');

    const ganttHtml = this._ganttHtml(projName, projOps, { print: true });

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Informe de Instalación — ${esc(projName)}</title>
<style>
  @page { size: letter portrait; margin: 0.65in 0.75in; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Helvetica Neue', Arial, sans-serif; font-size: 10.5pt; color: #111; background: #fff; }
  .proj-hdr {
    display: flex; justify-content: space-between; align-items: flex-end;
    border-bottom: 2.5pt solid #8B1A1A; padding-bottom: 8pt; margin-bottom: 12pt;
  }
  .proj-title { font-size: 15pt; font-weight: 700; color: #8B1A1A; letter-spacing: -0.02em; }
  .proj-date  { font-size: 9.5pt; color: #666; }
  h2.section {
    font-size: 11pt; font-weight: 700; color: #8B1A1A; letter-spacing: -0.01em;
    margin: 18pt 0 6pt; border-bottom: 1pt solid #e8e0db; padding-bottom: 3pt;
  }
  table { width: 100%; border-collapse: collapse; orphans: 3; widows: 3; }
  thead tr { background: #f4eeea; }
  th {
    font-size: 8.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
    color: #555; padding: 5pt 6pt; text-align: left; border-bottom: 1pt solid #c8b8b0; white-space: nowrap;
  }
  td { padding: 5pt 6pt; border-bottom: 0.5pt solid #e8e0db; font-size: 9.5pt; vertical-align: top; line-height: 1.3; }
  tr:last-child td { border-bottom: none; }
  .td-num  { width: 16pt; text-align: center; color: #888; font-size: 9pt; }
  .td-op   { width: 58pt; font-weight: 700; color: #8B1A1A; white-space: nowrap; }
  .td-desc { color: #111; }
  .td-est  { width: 80pt; }
  .td-pct  { width: 40pt; text-align: center; white-space: nowrap; }
  .td-inst { width: 110pt; }
  .td-dias { width: 90pt; white-space: nowrap; }
  .td-date { width: 60pt; white-space: nowrap; }
  .td-tipo { width: 18pt; text-align: center; }
  .cron-faint { color: #aaa; font-style: italic; }
  .inst-gantt-hdr { display: flex; gap: 16px; font-size: 9pt; color: #666; margin-bottom: 6pt; flex-wrap: wrap; }
  .inst-gantt-hdr strong { color: #111; }
  body { font-family: 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; color: #000; text-rendering: geometricPrecision; -webkit-font-smoothing: antialiased; }
td { font-size: 10pt; color: #000; }
th { font-size: 9pt; color: #333; }
tr { break-inside: avoid; page-break-inside: avoid; }
.act-foto { margin-top: 5pt; }
.act-foto img { display: block; max-width: 240pt; max-height: 180pt; border: 0.5pt solid #bbb; }
th { font-size: 8.5pt; }
.tbl-footer { margin-top: 10pt; font-size: 8pt; color: #aaa; text-align: right; }
.td-est.done { color: #15803d; font-weight: 700; }
.pg { break-before: page; page-break-before: always; }
.pg h2.section { margin-top: 0; }
.pg-cap { font-size: 9.5pt; color: #666; margin-bottom: 4pt; }
</style>
</head>
<body>
<div class="proj-hdr">
  <div class="proj-title">Informe de Instalación — ${esc(projName)}</div>
  <div class="proj-date">${todayFmt}</div>
</div>

<h2 class="section">Estado de las OPs</h2>
<table>
  <thead><tr>
    <th>#</th><th>No. OP</th><th>Descripción</th><th>Estatus</th><th>Avance</th><th>Instalador(es)</th>
    <th>Inicio instalación</th><th>Fin est. instalación</th><th>Fin est. retoques</th><th>Fin real</th>
  </tr></thead>
  <tbody>${opRows}</tbody>
</table>

<div class="pg">
  <div class="pg-cap">${esc(projName)}</div>
  <h2 class="section">Cronograma proyectado</h2>
  ${ganttHtml || '<p class="cron-faint">Sin datos suficientes para proyectar el cronograma.</p>'}
</div>

<div class="pg">
  <div class="pg-cap">${esc(projName)}</div>
  <h2 class="section">Actividad de los últimos 7 días</h2>
  <table>
    <thead><tr><th>Fecha</th><th>OP</th><th></th><th>Nota</th></tr></thead>
    <tbody>${activityRows || '<tr><td colspan="4" class="cron-faint">Sin actividad registrada esta semana.</td></tr>'}</tbody>
  </table>
  <div class="tbl-footer">${projOps.length} OP${projOps.length !== 1 ? 's' : ''} en instalación · Wood Concept Instalación</div>
</div>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=900,height=700');
    if (!win) { alert('Permite ventanas emergentes para imprimir.'); return; }
    win.document.write(html);
    win.document.close();
    win.focus();
    if (win.document.images.length) { const pend = [...win.document.images].map(im => im.complete ? null : new Promise(r => { im.onload = r; im.onerror = r; })); Promise.race([Promise.all(pend), new Promise(r => setTimeout(r, 20000))]).then(() => setTimeout(() => win.print(), 300)); return; }
setTimeout(() => win.print(), 400);
  },

  _opCardHtml(op) {
    const installers = this._instaladoresFor(op.id);
    const row        = this._installRow(op.id);
    const estatus     = op.status === 'completo' ? 'COMPLETADO' : (op.estatusInstalacion || 'SIN COMENZAR');
    const estColor    = ESTATUS_INSTALACION_COLORS[estatus] || '#b5bcc2';
    const expanded    = this._expanded.has(op.id);
    const completa    = row?.llego_completa;

    const searchText = `${op.project || ''} ${op.noOp || ''} ${op.name || ''}`.toLowerCase();

    return `
      <div class="inst-op-card" data-search="${esc(searchText)}">
        <div class="inst-op-hdr" data-op="${esc(op.id)}">
          <button class="inst-op-toggle" data-toggle="${esc(op.id)}">${expanded ? '▼' : '▶'}</button>
          ${op.noOp ? `<span class="cron-op-num">${esc(op.noOp)}</span>` : ''}
          <span class="cron-name">${esc(op.name)}</span>
          <span class="inst-est-badge" style="background:${estColor}22;color:${estColor};border-color:${estColor}66">${esc(estatus)}</span>
          ${row?.porcentaje != null ? `
            <span class="inst-pct" title="Avance de la OP">
              <span class="inst-pct-bar"><span style="width:${row.porcentaje}%"></span></span>${row.porcentaje}%
            </span>` : ''}
          ${installers.length ? `<span class="inst-installer-tag">👷 ${esc(installers.join(', '))}</span>` : '<span class="cron-faint">Sin instalador</span>'}
          ${op.enReproceso ? '<span class="badge-reproceso-sm" title="Estado en ClickUp: Reproceso">Reproceso</span>' : ''}
          ${completa === false ? '<span class="badge-reproceso-sm">Incompleta</span>' : ''}
        </div>
        ${expanded ? this._opDetailHtml(op, installers, row, estatus) : ''}
      </div>
    `;
  },

  _opDetailHtml(op, installers, row, estatus) {
    const bitacora    = this._bitacoraFor(op.id);
    const tipo         = this._draftTipo[op.id]  || 'nota';
    const texto        = this._draftTexto[op.id] || '';
    const installerOpts = this._instaladores.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
    const estatusOpts   = ESTATUS_INSTALACION_STAGES.map(s =>
      `<option value="${esc(s.id)}" ${s.id === estatus ? 'selected' : ''}>${esc(s.id)}</option>`).join('');

    // Fechas del cronograma que se muestran en las casillas
    const sched        = this._scheduleDates(op, row);
    const sinTiempo    = !row?.fecha_fin_plan && (row?.dias_estimados ?? this._DEFAULT_DIAS_ESTIMADOS) === 0;
    const schedFin     = sinTiempo ? '' : this._isoDate(sched.finish);
    const schedRetFin  = sched.retFinish ? this._isoDate(sched.retFinish) : '';
    const schedRetStart = row?.fecha_inicio_retoques || (sched.retFinish ? this._isoDate(sched.retStart) : '');
    const schedDias     = sinTiempo ? 0 : this._bizDaysBetween(sched.start, sched.finish);
    const schedRetDias  = sched.retFinish ? this._bizDaysBetween(sched.retStart, sched.retFinish) : 0;

    return `
      <div class="inst-op-detail">

        <div class="inst-detail-row">
          <div class="inst-detail-col">
            <label class="field-label">Instaladores</label>
            <div class="inst-chip-row">
              ${installers.map(name => `
                <span class="inst-chip">${esc(name)}
                  <button class="inst-chip-x" data-op="${esc(op.id)}" data-person="${esc(name)}">✕</button>
                </span>
              `).join('') || '<span class="cron-faint">Ninguno asignado</span>'}
            </div>
            <div class="inst-add-row">
              <select class="field-input inst-add-installer" data-op="${esc(op.id)}">
                <option value="">— Agregar instalador —</option>
                ${installerOpts}
              </select>
            </div>
          </div>

          <div class="inst-detail-col">
            <label class="field-label">Estatus instalación</label>
            <select class="field-input inst-estatus-sel" data-op="${esc(op.id)}">${estatusOpts}</select>

            <label class="field-label" style="margin-top:10px">Avance (%)</label>
            <select class="field-input inst-pct-sel" data-op="${esc(op.id)}" style="max-width:110px">
              <option value="" ${row?.porcentaje == null ? 'selected' : ''}>—</option>
              ${Array.from({ length: 21 }, (_, i) => i * 5).map(p =>
                `<option value="${p}" ${row?.porcentaje === p ? 'selected' : ''}>${p}%</option>`).join('')}
            </select>

            <label class="field-label" style="margin-top:10px">¿Llegó completa de fábrica?</label>
            <div class="inst-completa-row">
              <button class="btn-sm ${row?.llego_completa === true  ? 'btn-primary' : 'btn-secondary'}" data-op="${esc(op.id)}" data-completa="true">Sí</button>
              <button class="btn-sm ${row?.llego_completa === false ? 'btn-primary' : 'btn-secondary'}" data-op="${esc(op.id)}" data-completa="false">No</button>
            </div>
            ${row?.llego_completa === false ? `
              <input type="text" class="field-input inst-faltante-inp" data-op="${esc(op.id)}"
                placeholder="¿Qué faltó?" value="${esc(row?.faltante || '')}">
            ` : ''}
          </div>

          <div class="inst-detail-col">
            <label class="field-label">Fechas</label>
            <div class="inst-dates">
              ${[
                ['envio',  'Envío a sitio',      this._isoDate(op.envioInstalacion)],
                ['inicio', 'Inicio instalación', this._isoDate(op.inicioInstalacion)],
                ['fin',    'Fin instalación',    row?.fecha_fin || ''],
              ].map(([kind, lbl, val]) => `
                <span class="inst-date-row">
                  <span class="inst-date-lbl">${lbl}:</span>
                  <input type="date" class="field-input inst-fecha-inp" data-op="${esc(op.id)}" data-kind="${kind}" value="${val}">
                  <button class="btn-secondary btn-sm inst-btn-fecha-hoy" data-op="${esc(op.id)}" data-kind="${kind}">Hoy</button>
                </span>
              `).join('')}
            </div>
            <label class="field-label">Inicio del cronograma <span style="font-weight:400;color:#888">(queda fija; solo cambia si la cambias)</span></label>
            <input type="date" class="field-input inst-plan-inp" data-op="${esc(op.id)}" value="${this._isoDate(this._scheduleDates(op, row).start)}" style="max-width:170px">
            <label class="field-label" style="margin-top:8px">Instalación — fin estimado <span style="font-weight:400;color:#888">(pon la fecha <b>o</b> los días hábiles; vacío / 0 = sin tiempo estipulado)</span></label>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <input type="date" class="field-input inst-fin-plan-inp" data-op="${esc(op.id)}" value="${schedFin}" style="max-width:170px">
              <span style="color:#888">o</span>
              <input type="number" min="0" class="field-input inst-dias-estimados-inp" data-op="${esc(op.id)}" value="${schedDias}" style="max-width:80px" title="Días hábiles de instalación (lun–sáb) contados desde el inicio">
              <span style="color:#888;font-size:12px">días</span>
            </div>
            <label class="field-label" style="margin-top:8px">Inicio de retoques <span style="font-weight:400;color:#888">(opcional; si lo dejas vacío empieza al terminar la instalación)</span></label>
            <input type="date" class="field-input inst-ret-inp" data-op="${esc(op.id)}" value="${schedRetStart}" style="max-width:170px">
            <label class="field-label" style="margin-top:8px">Retoques — fin <span style="font-weight:400;color:#888">(fecha <b>o</b> días hábiles; vacío / 0 = sin etapa de retoques)</span></label>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <input type="date" class="field-input inst-fin-ret-inp" data-op="${esc(op.id)}" value="${schedRetFin}" style="max-width:170px">
              <span style="color:#888">o</span>
              <input type="number" min="0" class="field-input inst-dias-retoques-inp" data-op="${esc(op.id)}" value="${schedRetDias}" style="max-width:80px" title="Días hábiles de retoques (lun–sáb) contados desde el inicio de retoques">
              <span style="color:#888;font-size:12px">días</span>
            </div>
            ${op.status !== 'completo' ? `<button class="btn-primary btn-sm inst-btn-completar" data-op="${esc(op.id)}" style="margin-top:8px">✔ Marcar instalación completa</button>` : ''}
          </div>
        </div>

        <div class="inst-bitacora">
          <div class="inst-bitacora-hdr">Bitácora</div>
          <div class="inst-bitacora-compose">
            <select class="field-input inst-tipo-sel" data-op="${esc(op.id)}">${this._tipoOptions(tipo)}</select>
            <textarea class="field-input inst-texto-inp" data-op="${esc(op.id)}" placeholder="Comentario...">${esc(texto)}</textarea>
            <div class="inst-foto-row">
              ${this._fotoUploading[op.id] ? '<span class="btn-secondary btn-sm inst-foto-label">⏳ Subiendo...</span>'
                : this._draftFoto[op.id] ? '<span class="btn-secondary btn-sm inst-foto-label">✅ Foto lista</span>'
                : `
                <label class="btn-secondary btn-sm inst-foto-label" for="foto-cam-${esc(op.id)}">📷 Tomar foto</label>
                <label class="btn-secondary btn-sm inst-foto-label" for="foto-gal-${esc(op.id)}">🖼 Adjuntar foto</label>
              `}
              <!-- capture="environment" forces the camera on phones; the second input has no capture so it opens the gallery/files -->
              <input type="file" accept="image/*" capture="environment" id="foto-cam-${esc(op.id)}"
                class="inst-foto-inp" data-op="${esc(op.id)}" style="display:none">
              <input type="file" accept="image/*" id="foto-gal-${esc(op.id)}"
                class="inst-foto-inp" data-op="${esc(op.id)}" style="display:none">
              ${this._draftFoto[op.id] ? `
                <img src="${esc(this._draftFoto[op.id])}" class="inst-foto-thumb">
                <button class="inst-foto-remove" data-op="${esc(op.id)}">✕</button>
              ` : ''}
            </div>
            <div class="inst-compose-actions">
              ${tipo === 'reproceso' ? `<button class="btn-secondary btn-sm inst-btn-reproceso-form" data-op="${esc(op.id)}">📋 Llenar formulario de reproceso</button>` : ''}
              <button class="btn-primary btn-sm inst-btn-guardar" data-op="${esc(op.id)}">Guardar</button>
            </div>
          </div>
          <ul class="inst-bitacora-list">
            ${bitacora.map(e => this._editingEntry === e.id ? `
              <li class="inst-bitacora-item inst-bitacora-editing">
                <select class="field-input inst-edit-tipo">${this._tipoOptions(this._editDraft.tipo, true)}</select>
                <textarea class="field-input inst-edit-texto">${esc(this._editDraft.texto)}</textarea>
                <span class="inst-bitacora-edit-actions">
                  <button class="btn-primary btn-sm inst-edit-save" data-id="${esc(e.id)}">Guardar</button>
                  <button class="btn-secondary btn-sm inst-edit-cancel">Cancelar</button>
                </span>
              </li>
            ` : `
              <li class="inst-bitacora-item ${e.es_reproceso ? 'inst-bitacora-reproceso' : ''}">
                <span class="inst-bitacora-tipo">${this._tipoIcon(e.tipo)}</span>
                <span class="inst-bitacora-texto">${esc(e.texto || '')}</span>
                ${e.foto_url ? `
                  <span class="inst-bitacora-foto-wrap">
                    <a href="${esc(e.foto_url)}" target="_blank" rel="noopener"><img src="${esc(e.foto_url)}" class="inst-foto-thumb"></a>
                    <button class="inst-bitacora-foto-del" data-id="${esc(e.id)}" data-url="${esc(e.foto_url)}" title="Borrar foto">✕</button>
                  </span>
                ` : ''}
                <span class="inst-bitacora-fecha">${new Date(e.created_at).toLocaleDateString('es-MX', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' })}</span>
                <button class="inst-bitacora-act inst-entry-edit" data-id="${esc(e.id)}" title="Editar">✏️</button>
                <button class="inst-bitacora-act inst-entry-del" data-id="${esc(e.id)}" title="Borrar entrada">🗑</button>
              </li>
            `).join('') || '<li class="cron-faint">Sin entradas todavía.</li>'}
          </ul>
        </div>
      </div>
    `;
  },

  // La pregunta "OP" del formulario de reprocesos es una lista desplegable: solo acepta la
  // opción EXACTA, con el mismo formato que arma el script "Lista de OPs":
  //   "26058-04 · NOMBRE DE LA OP (PROYECTO)"
  _etiquetaForm(op) {
    if (!op || !op.noOp) return '';
    const nombre = (op.name || '').trim(), proy = (op.project || '').trim();
    let e = String(op.noOp).trim() + ' · ' + nombre + (proy ? ' (' + proy + ')' : '');
    if (e.length > 250) e = e.slice(0, 247) + '...';
    return e;
  },

  _tipoIcon(tipo) {
    return { nota: '📝', inicio: '▶', pausa: '⏸', reanudado: '▶', cambio_sitio: '🔁', reproceso: '⚠', fin: '✔' }[tipo] || '📝';
  },

  _tipoOptions(selected, includeFin = false) {
    const tipos = [
      ['nota', '📝 Nota'], ['inicio', '▶ Inicio'], ['pausa', '⏸ Pausa'], ['reanudado', '▶ Reanudado'],
      ['cambio_sitio', '🔁 Cambio en sitio'], ['reproceso', '⚠ Reproceso'],
    ];
    if (includeFin) tipos.push(['fin', '✔ Fin']);
    return tipos.map(([v, l]) => `<option value="${v}" ${selected === v ? 'selected' : ''}>${l}</option>`).join('');
  },

  // Sets (or clears, when iso is '') one of the OP's install dates.
  // Envío / inicio live in ClickUp date fields; fin lives in Supabase
  // (instalacion_ops.fecha_fin) because ClickUp has no field for it.
  async _setFecha(opId, kind, iso) {
    const op = this._ops.find(o => o.id === opId);
    if (!op) return;
    if (kind === 'fin') {
      const prev = this._installRow(opId)?.fecha_fin || null;
      const saved = await DB.upsertInstalacionOp({ op_id: opId, fecha_fin: iso || null });
      this._upsertLocalInstalacionOp(saved);
      this._log(opId, 'fecha_fin', prev, iso || null);
    } else {
      const key = kind === 'envio' ? 'envioInstalacion' : 'inicioInstalacion';
      const fieldId = this._fieldIds[key];
      if (!fieldId) throw new Error('No se encontró el campo de fecha en ClickUp');
      const prev = op[key] ? this._isoDate(op[key]) : null;
      if (iso) {
        const [y, m, d] = iso.split('-').map(Number);
        const date = new Date(y, m - 1, d, 12);   // local noon — avoids shifting a day across time zones
        await PlantaAPI.setField(opId, fieldId, date.getTime());
        op[key] = date;
      } else {
        await PlantaAPI.removeField(opId, fieldId);
        op[key] = null;
      }
      this._log(opId, kind === 'envio' ? 'fecha_envio' : 'fecha_inicio', prev, iso || null);
      PlantaAPI.clearCache();
    }
    this._draw();
  },

  _bindInstalacion(wrap) {
    wrap.querySelectorAll('.inst-fecha-inp').forEach(inp => {
      inp.addEventListener('change', async () => {
        inp.disabled = true;
        try { await this._setFecha(inp.dataset.op, inp.dataset.kind, inp.value); }
        catch (e) { alert('Error: ' + e.message); inp.disabled = false; }
      });
    });
    wrap.querySelectorAll('.inst-btn-fecha-hoy').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true; btn.textContent = '...';
        try { await this._setFecha(btn.dataset.op, btn.dataset.kind, todayIso()); }
        catch (e) { alert('Error: ' + e.message); btn.disabled = false; btn.textContent = 'Hoy'; }
      });
    });

    wrap.querySelectorAll('.inst-pct-sel').forEach(sel => {
      sel.addEventListener('change', async () => {
        const opId = sel.dataset.op;
        const pct  = sel.value === '' ? null : parseInt(sel.value, 10);
        try {
          const prev = this._installRow(opId)?.porcentaje ?? null;
          const saved = await DB.upsertInstalacionOp({ op_id: opId, porcentaje: pct });
          this._upsertLocalInstalacionOp(saved);
          this._log(opId, 'porcentaje', prev, pct);
          this._draw();
        } catch (e) { alert('Error al guardar el porcentaje: ' + e.message); }
      });
    });

    // ── Editar / borrar entradas de la bitácora ──
    wrap.querySelectorAll('.inst-entry-edit').forEach(btn => {
      btn.addEventListener('click', () => {
        const entry = this._dbData.bitacoraInstalacion.find(e => e.id === btn.dataset.id);
        if (!entry) return;
        this._editingEntry = entry.id;
        this._editDraft = { tipo: entry.tipo || 'nota', texto: entry.texto || '' };
        this._draw();
      });
    });
    wrap.querySelectorAll('.inst-edit-tipo').forEach(sel => {
      sel.addEventListener('change', () => { this._editDraft.tipo = sel.value; });
    });
    wrap.querySelectorAll('.inst-edit-texto').forEach(ta => {
      ta.addEventListener('input', () => { this._editDraft.texto = ta.value; });
    });
    wrap.querySelectorAll('.inst-edit-cancel').forEach(btn => {
      btn.addEventListener('click', () => { this._editingEntry = null; this._draw(); });
    });
    wrap.querySelectorAll('.inst-edit-save').forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        btn.disabled = true;
        try {
          const saved = await DB.updateBitacoraEntry(id, {
            tipo:  this._editDraft.tipo,
            texto: this._editDraft.texto.trim() || null,
          });
          const arr = this._dbData.bitacoraInstalacion;
          const idx = arr.findIndex(e => e.id === id);
          if (idx >= 0) arr[idx] = saved;
          this._editingEntry = null;
          this._draw();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.disabled = false;
        }
      });
    });
    wrap.querySelectorAll('.inst-entry-del').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('¿Borrar esta entrada de la bitácora?')) return;
        const id = btn.dataset.id;
        const entry = this._dbData.bitacoraInstalacion.find(e => e.id === id);
        btn.disabled = true;
        try {
          await DB.deleteBitacoraEntry(id);
          if (entry?.foto_url) await DB.deleteFotoByUrl(entry.foto_url);
          this._dbData.bitacoraInstalacion = this._dbData.bitacoraInstalacion.filter(e => e.id !== id);
          this._draw();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.disabled = false;
        }
      });
    });

    wrap.querySelectorAll('[data-toggle]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.toggle;
        if (this._expanded.has(id)) this._expanded.delete(id); else this._expanded.add(id);
        this._draw();
      });
    });

    wrap.querySelectorAll('.inst-gantt-toggle').forEach(btn => {
      btn.addEventListener('click', () => {
        const proj = btn.dataset.proj;
        if (this._ganttOpen.has(proj)) this._ganttOpen.delete(proj); else this._ganttOpen.add(proj);
        this._draw();
      });
    });

    this._bindGanttDrag(wrap);

    wrap.querySelectorAll('.inst-shift-btn').forEach(btn => {
      btn.addEventListener('click', () => this._abrirMoverTodo(btn.dataset.proj));
    });

    wrap.querySelectorAll('.inst-print-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const proj = btn.dataset.proj;
        const projOps = this._ops.filter(o => (o.project || '(Sin proyecto)') === proj && (o.status === 'en instalacion' || o.status === 'completo'));
        this._printProyecto(proj, projOps);
      });
    });

    wrap.querySelectorAll('.inst-acta-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const proj = btn.dataset.proj;
        const projOps = this._ops.filter(o => (o.project || '(Sin proyecto)') === proj && (o.status === 'en instalacion' || o.status === 'completo'));
        Acta.open(proj, projOps);
      });
    });

    wrap.querySelectorAll('.inst-plan-inp').forEach(inp => {
      inp.addEventListener('change', async () => {
        const opId = inp.dataset.op;
        if (!inp.value) return;
        try {
          const saved = await this._saveSchedule(opId, { fecha_inicio_plan: inp.value });
          this._upsertLocalInstalacionOp(saved);
          this._draw();
        } catch (e) { alert('No se pudo guardar la fecha de inicio: ' + e.message + ' — ¿ya se crearon las columnas fecha_inicio_plan y fecha_inicio_retoques en Supabase?'); }
      });
    });

    wrap.querySelectorAll('.inst-ret-inp').forEach(inp => {
      inp.addEventListener('change', async () => {
        const opId = inp.dataset.op;
        if (!inp.value) return;
        try {
          const saved = await this._saveSchedule(opId, { fecha_inicio_retoques: inp.value });
          this._upsertLocalInstalacionOp(saved);
          this._draw();
        } catch (e) { alert('No se pudo guardar la fecha de retoques: ' + e.message + ' — ¿ya se crearon las columnas fecha_inicio_plan y fecha_inicio_retoques en Supabase?'); }
      });
    });

    // Fin de instalación / fin de retoques: se puede poner por FECHA o por cantidad de DÍAS hábiles
    // (lun–sáb, contados desde el inicio). Al cambiar uno, el otro se recalcula.
    // Fecha vacía o 0 días = sin tiempo estipulado / sin etapa de retoques.
    const guardarFin = async (opId, campo, valor) => {
      try {
        const saved = await this._saveSchedule(opId, { [campo]: valor });
        this._upsertLocalInstalacionOp(saved);
        this._draw();
      } catch (e) { alert('No se pudo guardar el cronograma: ' + e.message); }
    };
    [['.inst-fin-plan-inp', 'fecha_fin_plan'], ['.inst-fin-ret-inp', 'fecha_fin_retoques']].forEach(([sel, campo]) => {
      wrap.querySelectorAll(sel).forEach(inp => {
        inp.addEventListener('change', () => guardarFin(inp.dataset.op, campo, inp.value || null));
      });
    });
    wrap.querySelectorAll('.inst-dias-estimados-inp').forEach(inp => {
      inp.addEventListener('change', () => {
        const opId = inp.dataset.op;
        const op   = this._ops.find(o => o.id === opId);
        const n    = Math.max(0, parseInt(inp.value, 10) || 0);
        const fin  = (op && n > 0) ? this._isoDate(this._addBusinessDays(this._scheduleDates(op, this._installRow(opId)).start, n)) : null;
        guardarFin(opId, 'fecha_fin_plan', fin);
      });
    });
    wrap.querySelectorAll('.inst-dias-retoques-inp').forEach(inp => {
      inp.addEventListener('change', () => {
        const opId = inp.dataset.op;
        const op   = this._ops.find(o => o.id === opId);
        const n    = Math.max(0, parseInt(inp.value, 10) || 0);
        const fin  = (op && n > 0) ? this._isoDate(this._addBusinessDays(this._scheduleDates(op, this._installRow(opId)).retStart, n)) : null;
        guardarFin(opId, 'fecha_fin_retoques', fin);
      });
    });

    wrap.querySelectorAll('.inst-add-installer').forEach(sel => {
      sel.addEventListener('change', async () => {
        const opId = sel.dataset.op;
        const person = sel.value;
        if (!person) return;
        try {
          await DB.setAsignacion(opId, 'instalacion', person);
          this._dbData.asignaciones.push({ op_id: opId, etapa: 'instalacion', persona: person, fecha_asignacion: todayIso() });
          this._log(opId, 'instalador_agregado', null, person);
          await this._mirrorInstalador(opId);
          this._draw();
        } catch (e) { alert('Error: ' + e.message); }
      });
    });

    wrap.querySelectorAll('.inst-chip-x').forEach(btn => {
      btn.addEventListener('click', async () => {
        const opId = btn.dataset.op, person = btn.dataset.person;
        this._dbData.asignaciones = this._dbData.asignaciones.filter(
          a => !(a.op_id === opId && a.etapa === 'instalacion' && a.persona === person));
        DB.removeAsignacion(opId, person, 'instalacion').catch(e => console.warn('[Instalacion] remove:', e.message));
        this._log(opId, 'instalador_quitado', person, null);
        await this._mirrorInstalador(opId);
        this._draw();
      });
    });

    wrap.querySelectorAll('.inst-estatus-sel').forEach(sel => {
      sel.addEventListener('change', async () => {
        const opId = sel.dataset.op;
        const value = sel.value;
        const op = this._ops.find(o => o.id === opId);
        const optId = this._fieldIds.estatusInstalacionOpts?.[normStr(value)];
        if (!optId || !this._fieldIds.estatusInstalacion) return;
        try {
          const prev = op?.estatusInstalacion || 'SIN COMENZAR';
          await PlantaAPI.setField(opId, this._fieldIds.estatusInstalacion, optId);
          if (op) op.estatusInstalacion = value;
          this._log(opId, 'estatus_instalacion', prev, value);
          PlantaAPI.clearCache();
          this._draw();
        } catch (e) { alert('Error: ' + e.message); }
      });
    });

    wrap.querySelectorAll('[data-completa]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const opId = btn.dataset.op;
        const val  = btn.dataset.completa === 'true';
        try {
          const saved = await DB.upsertInstalacionOp({ op_id: opId, llego_completa: val });
          this._upsertLocalInstalacionOp(saved);
          this._draw();
        } catch (e) { alert('Error: ' + e.message); }
      });
    });

    wrap.querySelectorAll('.inst-faltante-inp').forEach(inp => {
      inp.addEventListener('change', async () => {
        const opId = inp.dataset.op;
        try {
          const saved = await DB.upsertInstalacionOp({ op_id: opId, faltante: inp.value });
          this._upsertLocalInstalacionOp(saved);
        } catch (e) { console.warn('[Instalacion] faltante save:', e.message); }
      });
    });

    wrap.querySelectorAll('.inst-tipo-sel').forEach(sel => {
      sel.addEventListener('change', () => { this._draftTipo[sel.dataset.op] = sel.value; this._draw(); });
    });
    wrap.querySelectorAll('.inst-texto-inp').forEach(ta => {
      ta.addEventListener('input', () => { this._draftTexto[ta.dataset.op] = ta.value; });
    });

    wrap.querySelectorAll('.inst-btn-reproceso-form').forEach(btn => {
      btn.addEventListener('click', () => {
        const opId = btn.dataset.op;
        const op = this._ops.find(o => o.id === opId);
        const url = buildReprocesoFormUrl({
          cliente: op?.project || '',
          op:      this._etiquetaForm(op) || op?.noOp || '',
          motivo:  this._draftTexto[opId] || '',
        });
        window.open(url, '_blank');
      });
    });

    wrap.querySelectorAll('.inst-btn-guardar').forEach(btn => {
      btn.addEventListener('click', async () => {
        const opId  = btn.dataset.op;
        const tipo  = this._draftTipo[opId] || 'nota';
        const texto = (this._draftTexto[opId] || '').trim();
        const fotoUrl = this._draftFoto[opId] || null;
        if (!texto && !fotoUrl) return;
        btn.disabled = true;
        try {
          const saved = await DB.addBitacoraEntry({ op_id: opId, tipo, texto: texto || null, es_reproceso: tipo === 'reproceso', foto_url: fotoUrl });
          this._dbData.bitacoraInstalacion.unshift(saved);
          delete this._draftTexto[opId];
          delete this._draftFoto[opId];
          this._draftTipo[opId] = 'nota';
          this._draw();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.disabled = false;
        }
      });
    });

    wrap.querySelectorAll('.inst-foto-inp').forEach(inp => {
      inp.addEventListener('change', async () => {
        const opId = inp.dataset.op;
        const file = inp.files?.[0];
        if (!file) return;
        this._fotoUploading[opId] = true;
        this._draw();
        try {
          const url = await DB.uploadFoto(opId, file);
          this._draftFoto[opId] = url;
        } catch (e) {
          alert('No se pudo subir la foto: ' + e.message);
        } finally {
          delete this._fotoUploading[opId];
          this._draw();
        }
      });
    });

    wrap.querySelectorAll('.inst-foto-remove').forEach(btn => {
      btn.addEventListener('click', () => {
        delete this._draftFoto[btn.dataset.op];
        this._draw();
      });
    });

    // Deletes a photo already attached to a saved bitácora entry (keeps
    // the entry itself — just clears its foto_url — and best-effort
    // removes the underlying file from Storage).
    wrap.querySelectorAll('.inst-bitacora-foto-del').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('¿Borrar esta foto?')) return;
        const id = btn.dataset.id, url = btn.dataset.url;
        btn.disabled = true;
        try {
          await DB.updateBitacoraFoto(id, null);
          await DB.deleteFotoByUrl(url);
          const entry = this._dbData.bitacoraInstalacion.find(e => e.id === id);
          if (entry) entry.foto_url = null;
          this._draw();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.disabled = false;
        }
      });
    });

    wrap.querySelectorAll('.inst-btn-completar').forEach(btn => {
      btn.addEventListener('click', async () => {
        const opId = btn.dataset.op;
        const op = this._ops.find(o => o.id === opId);
        btn.disabled = true; btn.textContent = '...';
        try {
          // Solo cambia el estado de la tarea en ClickUp a "completo": no toca fecha de fin, bitácora ni estatus de instalación.
          const stName = App._data?.completoStatus || 'completo';
          await PlantaAPI.setStatus(opId, stName);
          if (op) { op.status = 'completo'; op.statusRaw = stName; }
          this._log(opId, 'estado', 'en instalacion', 'completo');
          PlantaAPI.clearCache();
          this._draw();
        } catch (e) {
          alert('Error: ' + e.message);
          btn.disabled = false; btn.textContent = '✔ Marcar instalación completa';
        }
      });
    });
  },

  _upsertLocalInstalacionOp(row) {
    if (!row) return;
    const arr = this._dbData.instalacionOps;
    const idx = arr.findIndex(r => r.op_id === row.op_id);
    if (idx >= 0) arr[idx] = row; else arr.push(row);
  },

  // Mirrors the *first* assigned installer into ClickUp's single-select
  // INSTALADORES dropdown — best-effort, since ClickUp can only hold one
  // value there even when several installers are assigned in the app.
  async _mirrorInstalador(opId) {
    const names  = this._instaladoresFor(opId);
    const optId  = names.length === 1 ? this._fieldIds.instaladorOpts?.[normStr(names[0])] : null;
    if (!optId || !this._fieldIds.instaladores) return;
    try {
      await PlantaAPI.setField(opId, this._fieldIds.instaladores, optId);
      PlantaAPI.clearCache();
    } catch (e) { console.warn('[Instalacion] mirror instalador failed:', e.message); }
  },

  // ── 📊 Rendimiento de instaladores ───────────────────────────

  _renderRendimiento() {
    const asignaciones = (this._dbData?.asignaciones || []).filter(a => a.etapa === 'instalacion');
    const names = [...new Set(asignaciones.map(a => a.persona))].sort();
    if (!names.length) return '<div class="cron-empty">Todavía no hay instaladores asignados.</div>';

    const opsById = Object.fromEntries(this._ops.map(o => [o.id, o]));
    const rows = names.map(name => {
      const myOpIds = asignaciones.filter(a => a.persona === name).map(a => a.op_id);
      const total = myOpIds.length;
      const finishedRows = myOpIds
        .map(id => this._installRow(id))
        .filter(r => r && r.fecha_fin);
      const completed = finishedRows.length;
      const durations = finishedRows.map(r => {
        const op = opsById[r.op_id];
        const start = op?.inicioInstalacion;
        if (!start) return null;
        return daysBetween(start, new Date(r.fecha_fin + 'T12:00:00'));
      }).filter(d => d !== null && d >= 0);
      const avgDays = durations.length ? (durations.reduce((a,b)=>a+b,0) / durations.length) : null;
      const reprocesos = (this._dbData?.bitacoraInstalacion || [])
        .filter(e => e.es_reproceso && myOpIds.includes(e.op_id)).length;
      const incompletas = myOpIds.filter(id => this._installRow(id)?.llego_completa === false).length;
      return { name, total, completed, avgDays, reprocesos, incompletas };
    }).sort((a, b) => b.completed - a.completed);

    return `
      <table class="ranking-table">
        <thead><tr>
          <th>Instalador</th><th>OPs asignadas</th><th>Completadas</th>
          <th>Prom. días/OP</th><th>Reprocesos</th><th>Llegaron incompletas</th>
        </tr></thead>
        <tbody>
          ${rows.map(r => `
            <tr>
              <td data-label="Instalador">${esc(r.name)}</td>
              <td style="text-align:center" data-label="OPs asignadas">${r.total}</td>
              <td style="text-align:center" data-label="Completadas">${r.completed}</td>
              <td style="text-align:center" data-label="Prom. días/OP">${r.avgDays !== null ? r.avgDays.toFixed(1) : '—'}</td>
              <td style="text-align:center" data-label="Reprocesos">${r.reprocesos || 0}</td>
              <td style="text-align:center" data-label="Llegaron incompletas">${r.incompletas || 0}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  },
};
