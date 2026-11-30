// ─────────────────────────────────────────────────────────────
// js/db.js — Supabase client + CRUD operations for Instalación
//
// Uses the SAME Supabase project as wood-concept-planta — this app
// only reads/writes the tables it needs (asignaciones with
// etapa='instalacion', plus its own bitacora_instalacion and
// instalacion_ops), so both apps can run side by side safely.
// ─────────────────────────────────────────────────────────────

const SUPABASE_URL  = 'https://uldbmnvstmeukkqdunnz.supabase.co';
const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVsZGJtbnZzdG1ldWtrcWR1bm56Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE4NzY2MDEsImV4cCI6MjA5NzQ1MjYwMX0.SvaLILKDyO-c9Hl4OQktBjQYysvMkK9wRsh-JxiNPmo';

const DB = {
  _sb: null,

  init() {
    this._sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON);
  },

  async _q(fn) {
    const { data, error } = await fn(this._sb);
    if (error) { console.error('[DB]', error.message); throw error; }
    return data;
  },

  // ════════════════════════════════════════════════════════
  // ASIGNACIONES  (reused from planta — op_id + etapa + persona = unique.
  // This app only ever writes etapa='instalacion' rows.)
  // ════════════════════════════════════════════════════════
  async getAsignaciones() {
    return this._q(sb => sb.from('asignaciones').select('*').eq('etapa', 'instalacion'));
  },

  async setAsignacion(op_id, etapa, persona, fecha_asignacion = null, comentario = null) {
    return this._q(sb => sb.from('asignaciones').upsert(
      { op_id, etapa, persona,
        fecha_asignacion: fecha_asignacion || new Date().toISOString().slice(0, 10),
        comentario: comentario ?? null,
      },
      { onConflict: 'op_id,etapa,persona' }
    ));
  },

  async removeAsignacion(op_id, persona = null, etapa = null) {
    let q = this._sb.from('asignaciones').delete().eq('op_id', op_id);
    if (persona) q = q.eq('persona', persona);
    if (etapa)   q = q.eq('etapa', etapa);
    const { error } = await q;
    if (error) throw error;
  },

  // ════════════════════════════════════════════════════════
  // INSTALADORES  (roster the app's dropdown is built from — kept in
  // Supabase, not ClickUp, because the ClickUp API can't add options to
  // its INSTALADORES dropdown field. Names that DO match an existing
  // ClickUp option still get mirrored there; the rest just live here.)
  // ════════════════════════════════════════════════════════
  async getInstaladores() {
    return this._q(sb => sb.from('instaladores').select('*').eq('activo', true).order('nombre'));
  },

  async addInstalador(nombre) {
    return this._q(sb => sb.from('instaladores').upsert({ nombre, activo: true }, { onConflict: 'nombre' }));
  },

  async setInstaladorActivo(nombre, activo) {
    return this._q(sb => sb.from('instaladores').update({ activo }).eq('nombre', nombre));
  },

  // ════════════════════════════════════════════════════════
  // BITACORA_INSTALACION  (event log per OP: notas, pausas, cambios en
  // sitio, reprocesos)
  // ════════════════════════════════════════════════════════
  async getBitacoraInstalacion() {
    return this._q(sb => sb.from('bitacora_instalacion').select('*').order('created_at', { ascending: false }));
  },

  async addBitacoraEntry({ op_id, tipo = 'nota', texto = null, autor = null, es_reproceso = false, foto_url = null }) {
    return this._q(sb => sb.from('bitacora_instalacion')
      .insert({ op_id, tipo, texto, autor, es_reproceso, foto_url })
      .select().single());
  },

  async updateBitacoraEntry(id, { tipo, texto }) {
    return this._q(sb => sb.from('bitacora_instalacion')
      .update({ tipo, texto, es_reproceso: tipo === 'reproceso' })
      .eq('id', id).select().single());
  },

  async deleteBitacoraEntry(id) {
    const { error } = await this._sb.from('bitacora_instalacion').delete().eq('id', id);
    if (error) throw error;
  },

  // ── Fotos (Supabase Storage bucket "instalacion-fotos") ─────
  FOTOS_BUCKET: 'instalacion-fotos',

  async uploadFoto(opId, file) {
    const ext  = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const path = `${opId}/${Date.now()}.${ext}`;
    const { error } = await this._sb.storage.from(this.FOTOS_BUCKET).upload(path, file, { contentType: file.type });
    if (error) throw error;
    const { data } = this._sb.storage.from(this.FOTOS_BUCKET).getPublicUrl(path);
    return data.publicUrl;
  },

  // Best-effort — removes the underlying file so deleting a photo doesn't
  // just orphan it in Storage. Never throws: a failed cleanup shouldn't
  // block clearing the reference on the bitácora entry itself.
  async deleteFotoByUrl(url) {
    const marker = `/${this.FOTOS_BUCKET}/`;
    const idx = (url || '').indexOf(marker);
    if (idx === -1) return;
    const path = url.slice(idx + marker.length);
    try { await this._sb.storage.from(this.FOTOS_BUCKET).remove([path]); }
    catch (e) { console.warn('[DB] deleteFotoByUrl:', e.message); }
  },

  async updateBitacoraFoto(id, foto_url) {
    return this._q(sb => sb.from('bitacora_instalacion').update({ foto_url }).eq('id', id).select().single());
  },

  // ════════════════════════════════════════════════════════
  // INSTALACION_OPS  (per-OP install tracking that ClickUp has no field
  // for: fecha de fin real, y si la OP llegó completa desde fábrica)
  // ════════════════════════════════════════════════════════
  async getInstalacionOps() {
    return this._q(sb => sb.from('instalacion_ops').select('*'));
  },

  async upsertInstalacionOp({ op_id, fecha_fin, llego_completa, faltante, dias_estimados, dias_retoques, porcentaje, fecha_inicio_plan, fecha_inicio_retoques, fecha_fin_plan, fecha_fin_retoques }) {
    const row = { op_id, updated_at: new Date().toISOString() };
    if (fecha_fin_plan        !== undefined) row.fecha_fin_plan        = fecha_fin_plan;
    if (fecha_fin_retoques    !== undefined) row.fecha_fin_retoques    = fecha_fin_retoques;
    if (fecha_inicio_plan     !== undefined) row.fecha_inicio_plan     = fecha_inicio_plan;
    if (fecha_inicio_retoques !== undefined) row.fecha_inicio_retoques = fecha_inicio_retoques;
    if (porcentaje      !== undefined) row.porcentaje     = porcentaje;
    if (fecha_fin       !== undefined) row.fecha_fin      = fecha_fin;
    if (llego_completa  !== undefined) row.llego_completa = llego_completa;
    if (faltante        !== undefined) row.faltante       = faltante;
    if (dias_estimados  !== undefined) row.dias_estimados = dias_estimados;
    if (dias_retoques   !== undefined) row.dias_retoques  = dias_retoques;
    return this._q(sb => sb.from('instalacion_ops').upsert(row, { onConflict: 'op_id' }).select().single());
  },

  // ════════════════════════════════════════════════════════
  // CAMBIOS_INSTALACION  (registro de cambios de días, fechas, avance,
  // instaladores, estatus y OPs completadas: alimenta el informe
  // "🔔 Actualizaciones")
  // ════════════════════════════════════════════════════════
  async getCambios(desdeIso) {
    return this._q(sb => sb.from('cambios_instalacion').select('*')
      .gte('created_at', desdeIso).order('created_at', { ascending: true }).limit(5000));
  },

  async addCambio({ op_id, campo, anterior = null, nuevo = null, detalle = null }) {
    return this._q(sb => sb.from('cambios_instalacion').insert({ op_id, campo, anterior, nuevo, detalle }));
  },

  async deleteCambio(id) {
    const { error } = await this._sb.from('cambios_instalacion').delete().eq('id', id);
    if (error) throw error;
  },

  // ════════════════════════════════════════════════════════
  // ACTAS_ENTREGA  (Acta de Entrega Final por proyecto, con firmas en
  // pantalla guardadas como PNG)
  // ════════════════════════════════════════════════════════
  async getActas(proyecto_key) {
    return this._q(sb => sb.from('actas_entrega').select('*').eq('proyecto_key', proyecto_key).order('created_at', { ascending: false }));
  },

  async saveActa(rec) {
    return this._q(sb => sb.from('actas_entrega')
      .upsert({ ...rec, updated_at: new Date().toISOString() }, { onConflict: 'id' })
      .select().single());
  },

  async deleteActa(id) {
    const { error } = await this._sb.from('actas_entrega').delete().eq('id', id);
    if (error) throw error;
  },
  // ════════════════════════════════════════════════════════
  // SETUP — create tables if they don't exist (run once in the
  // Supabase SQL editor; kept here for reference)
  // ════════════════════════════════════════════════════════
  SETUP_SQL: `
    create table if not exists bitacora_instalacion (
      id               uuid primary key default gen_random_uuid(),
      op_id            text not null,
      tipo             text not null default 'nota',
      texto            text,
      autor            text,
      es_reproceso     boolean not null default false,
      created_at       timestamptz not null default now()
    );

    create table if not exists instalacion_ops (
      op_id            text primary key,
      fecha_fin        date,
      llego_completa   boolean,
      faltante         text,
      dias_estimados   integer,
      dias_retoques    integer,
      updated_at       timestamptz not null default now()
    );

    alter table instalacion_ops add column if not exists dias_retoques integer;
    alter table instalacion_ops add column if not exists porcentaje integer;
    alter table instalacion_ops add column if not exists fecha_inicio_plan date;
    alter table instalacion_ops add column if not exists fecha_inicio_retoques date;
    alter table instalacion_ops add column if not exists fecha_fin_plan date;
    alter table instalacion_ops add column if not exists fecha_fin_retoques date;

    create table if not exists instaladores (
      nombre           text primary key,
      activo           boolean not null default true,
      created_at       timestamptz not null default now()
    );

    alter table bitacora_instalacion add column if not exists foto_url text;

    insert into storage.buckets (id, name, public)
    values ('instalacion-fotos', 'instalacion-fotos', true)
    on conflict (id) do nothing;

    drop policy if exists "Public read instalacion-fotos" on storage.objects;
    create policy "Public read instalacion-fotos" on storage.objects
      for select using (bucket_id = 'instalacion-fotos');

    drop policy if exists "Anon upload instalacion-fotos" on storage.objects;
    create policy "Anon upload instalacion-fotos" on storage.objects
      for insert with check (bucket_id = 'instalacion-fotos');
    create table if not exists actas_entrega (
      id                  uuid primary key,
      proyecto            text not null,
      proyecto_key        text not null,
      contratante         text,
      cotizacion          text,
      ops                 jsonb,
      fecha               date,
      observaciones       text,
      contratista_nombre  text,
      contratista_cargo   text,
      contratante_nombre  text,
      contratante_cargo   text,
      contratante_empresa text,
      firma_contratista   text,
      firma_contratante   text,
      foto_url            text,
      created_at          timestamptz not null default now(),
      updated_at          timestamptz not null default now()
    );

    create table if not exists cambios_instalacion (
      id          uuid primary key default gen_random_uuid(),
      op_id       text not null,
      campo       text not null,
      anterior    text,
      nuevo       text,
      detalle     text,
      created_at  timestamptz not null default now()
    );
    create index if not exists cambios_instalacion_fecha_idx on cambios_instalacion (created_at desc);

    alter table cambios_instalacion enable row level security;
    drop policy if exists "cambios_instalacion acceso publico" on cambios_instalacion;
    create policy "cambios_instalacion acceso publico" on cambios_instalacion
      for all to anon, authenticated using (true) with check (true);

    alter table actas_entrega enable row level security;
    drop policy if exists "actas_entrega acceso publico" on actas_entrega;
    create policy "actas_entrega acceso publico" on actas_entrega
      for all to anon, authenticated using (true) with check (true);  `,
};
