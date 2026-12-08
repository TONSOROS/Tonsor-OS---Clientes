/**
 * Siringo Barber Clientes · Puente con TONSOR OS (Vercel)
 *
 * Lee de TONSOR OS (solo lectura, vía la función siringo_bridge) los clientes y
 * los cortes de SIRINGO BARBER, vincula por teléfono y aplica los sellos.
 *
 * POST /api/sync   { modo: 'yo' | 'todo' | 'importables' | 'importar', ids? }
 *   yo           (cliente) sincroniza solo su tarjeta
 *   todo         (admin)   sincroniza todos los clientes vinculados
 *   importables  (admin)   lista clientes de TONSOR que aún no tienen cuenta
 *   importar     (admin)   crea cuentas para los ids elegidos (máx. 25 por llamada)
 *
 * Variables de entorno extra (además de las de /api/clientes):
 *   TONSOR_SUPABASE_URL        URL del Supabase de TONSOR OS
 *   TONSOR_SUPABASE_ANON_KEY   clave anon de TONSOR OS (solo puede llamar a siringo_bridge)
 *   TONSOR_BRIDGE_TOKEN        token secreto del puente
 *   SERVICIOS_CORTE            (opcional) por defecto "corte,corte + barba"
 *   SYNC_DESDE                 (opcional) AAAA-MM-DD: primer día que cuenta. Si falta,
 *                              cuenta desde el día de la primera sincronización.
 */
const {
  HttpError, supa, checkEnv, requireUser, usuarioExiste, crearCuenta,
  genPassword, slugUsuario, responder,
} = require('./_lib');

const T_URL = (process.env.TONSOR_SUPABASE_URL || '').replace(/\/$/, '');
const T_KEY = process.env.TONSOR_SUPABASE_ANON_KEY;
const T_TOKEN = process.env.TONSOR_BRIDGE_TOKEN;
const SERVICIOS = (process.env.SERVICIOS_CORTE || 'corte,corte + barba')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

const hoyAR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' });

/** Últimos 8 dígitos: iguala "11 5555-0101", "+54 9 11 5555 0101", "011 15 5555 0101"... */
function tel8(t) {
  const d = String(t || '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(-8) : '';
}

async function getDesde() {
  const env = process.env.SYNC_DESDE;
  if (env && /^\d{4}-\d{2}-\d{2}$/.test(env)) return env;
  const leer = async () => {
    const r = await supa('/rest/v1/ajustes?clave=eq.sync_desde&select=valor');
    return r.ok && Array.isArray(r.data) && r.data[0] ? r.data[0].valor : null;
  };
  let v = await leer();
  if (!v) {
    await supa('/rest/v1/ajustes', {
      method: 'POST', body: { clave: 'sync_desde', valor: hoyAR() },
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
    });
    v = (await leer()) || hoyAR();
  }
  return v;
}

async function leerTonsor(desde) {
  const headers = { apikey: T_KEY, 'Content-Type': 'application/json' };
  if (/^eyJ/.test(T_KEY)) headers.Authorization = `Bearer ${T_KEY}`; // claves nuevas (sb_publishable_) no llevan Bearer
  let r;
  try {
    r = await fetch(`${T_URL}/rest/v1/rpc/siringo_bridge`, {
      method: 'POST', headers,
      body: JSON.stringify({ p_token: T_TOKEN, p_desde: desde, p_servicios: SERVICIOS }),
    });
  } catch (e) {
    throw new HttpError(502, 'No se pudo conectar con TONSOR OS');
  }
  if (!r.ok) throw new HttpError(502, 'TONSOR OS rechazó la consulta. Revisá la URL, la clave y el token del puente.');
  const data = await r.json();
  return { clientes: data.clientes || [], visitas: data.visitas || [] };
}

async function enLotes(items, n, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += n) out.push(...(await Promise.all(items.slice(i, i + n).map(fn))));
  return out;
}

/** Vincula por teléfono y aplica las visitas. soloId = id de perfil (modo cliente). */
async function sincronizar(soloId) {
  const desde = await getDesde();
  const t = await leerTonsor(desde);

  const pr = await supa(`/rest/v1/perfiles?rol=eq.cliente&activo=eq.true${soloId ? `&id=eq.${soloId}` : ''}&select=id,telefono,tonsor_cliente_id`);
  if (!pr.ok) throw new HttpError(500, 'No se pudieron leer los clientes');
  const perfiles = pr.data;

  // 1) Vincular por teléfono (solo si hay exactamente 1 cliente de TONSOR con ese teléfono)
  const porTel = new Map();
  for (const c of t.clientes) {
    const k = tel8(c.telefono);
    if (k) porTel.set(k, [...(porTel.get(k) || []), c]);
  }
  let vinculados = 0;
  for (const p of perfiles.filter((x) => !x.tonsor_cliente_id)) {
    const cand = porTel.get(tel8(p.telefono));
    if (cand && cand.length === 1) {
      const r = await supa(`/rest/v1/perfiles?id=eq.${p.id}`, {
        method: 'PATCH', body: { tonsor_cliente_id: String(cand[0].id) }, headers: { Prefer: 'return=minimal' },
      });
      if (r.ok) { p.tonsor_cliente_id = String(cand[0].id); vinculados++; }
    }
  }

  // 2) Aplicar visitas
  const porCliente = new Map();
  for (const v of t.visitas) porCliente.set(String(v.cliente_id), [...(porCliente.get(String(v.cliente_id)) || []), v]);

  const tot = { nuevos: 0, anulados: 0, canjes: 0, pendientes: 0 };
  const vinc = perfiles.filter((p) => p.tonsor_cliente_id);
  const res = await enLotes(vinc, 8, async (p) => {
    const r = await supa('/rest/v1/rpc/sync_aplicar', {
      method: 'POST',
      body: { p_cliente: p.id, p_visitas: porCliente.get(p.tonsor_cliente_id) || [], p_desde: desde },
    });
    return r.ok && r.data ? r.data : null;
  });
  for (const r of res) if (r) for (const k of Object.keys(tot)) tot[k] += Number(r[k] || 0);

  return { ...tot, vinculados, clientes: vinc.length, desde };
}

async function importables() {
  const t = await leerTonsor(hoyAR());
  const pr = await supa('/rest/v1/perfiles?rol=eq.cliente&select=telefono,tonsor_cliente_id');
  const perfiles = pr.ok ? pr.data : [];
  const ids = new Set(perfiles.map((p) => p.tonsor_cliente_id).filter(Boolean));
  const tels = new Set(perfiles.map((p) => tel8(p.telefono)).filter(Boolean));

  const pendientes = t.clientes.filter((c) => !ids.has(String(c.id)));
  const conTel = pendientes.filter((c) => tel8(c.telefono));
  const cuenta = new Map();
  for (const c of conTel) cuenta.set(tel8(c.telefono), (cuenta.get(tel8(c.telefono)) || 0) + 1);

  const lista = conTel
    .filter((c) => !tels.has(tel8(c.telefono)))               // ya hay una cuenta con ese teléfono → se vincula sola
    .map((c) => ({ id: String(c.id), nombre: c.nombre, telefono: c.telefono, repetido: cuenta.get(tel8(c.telefono)) > 1 }))
    .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));

  return { clientes: lista, sinTelefono: pendientes.length - conTel.length, total: t.clientes.length, vinculados: ids.size };
}

async function importar(idsPedidos) {
  const pedidos = [...new Set((Array.isArray(idsPedidos) ? idsPedidos : []).map(String))].slice(0, 25);
  if (!pedidos.length) throw new HttpError(400, 'No hay clientes para importar');

  const t = await leerTonsor(hoyAR());
  const porId = new Map(t.clientes.map((c) => [String(c.id), c]));
  const ex = await supa('/rest/v1/perfiles?select=usuario,tonsor_cliente_id');
  const usados = new Set((ex.ok ? ex.data : []).map((p) => p.usuario));
  const vinculados = new Set((ex.ok ? ex.data : []).map((p) => p.tonsor_cliente_id).filter(Boolean));

  const creados = [];
  const errores = [];
  // Usuarios únicos asignados de antemano (evita choques entre cuentas del mismo lote)
  const trabajo = [];
  for (const id of pedidos) {
    const c = porId.get(id);
    if (!c) { errores.push({ nombre: id, error: 'No existe en TONSOR OS' }); continue; }
    if (vinculados.has(id)) { errores.push({ nombre: c.nombre, error: 'Ya tiene cuenta' }); continue; }
    const base = slugUsuario(c.nombre);
    let u = base, i = 2;
    while (usados.has(u)) u = `${base.slice(0, 26)}${i++}`;
    usados.add(u);
    trabajo.push({ c, usuario: u, password: genPassword(8) });
  }

  await enLotes(trabajo, 5, async ({ c, usuario, password }) => {
    try {
      await crearCuenta({ usuario, nombre: String(c.nombre || usuario).slice(0, 80), telefono: c.telefono, password, tonsorClienteId: c.id });
      creados.push({ nombre: c.nombre, usuario, password, telefono: c.telefono || '' });
    } catch (e) {
      errores.push({ nombre: c.nombre, error: e.message });
    }
  });
  creados.sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
  return { creados, errores };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); throw new HttpError(405, 'Método no permitido'); }
    checkEnv();
    const { user, perfil } = await requireUser(req);

    // Diagnóstico: solo el admin ve qué variable falta (nunca los valores)
    const faltan = [];
    if (!T_URL) faltan.push('TONSOR_SUPABASE_URL');
    else if (!/^https?:\/\//.test(T_URL)) faltan.push('TONSOR_SUPABASE_URL (debe empezar con https://)');
    if (!T_KEY) faltan.push('TONSOR_SUPABASE_ANON_KEY');
    if (!T_TOKEN) faltan.push('TONSOR_BRIDGE_TOKEN');
    if (faltan.length) {
      throw new HttpError(503, perfil.rol === 'admin'
        ? `Falta en Vercel: ${faltan.join(', ')}. Cargala en el entorno Production y hacé un Redeploy.`
        : 'El puente con TONSOR OS no está configurado');
    }
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const modo = body.modo;

    let out;
    if (modo === 'yo') {
      out = perfil.rol === 'cliente' ? await sincronizar(user.id) : { omitido: true };
    } else {
      if (perfil.rol !== 'admin') throw new HttpError(403, 'Solo el administrador puede hacer esto');
      if (modo === 'todo') out = await sincronizar(null);
      else if (modo === 'importables') out = await importables();
      else if (modo === 'importar') out = await importar(body.ids);
      else throw new HttpError(400, 'Modo inválido');
    }
    res.status(200).json(out);
  } catch (e) {
    responder(res, e);
  }
};
