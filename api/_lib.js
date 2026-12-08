/**
 * Utilidades compartidas por las funciones serverless (el guion bajo hace que
 * Vercel NO lo exponga como endpoint).
 */
const crypto = require('crypto');

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const ANON = process.env.SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DOMAIN = process.env.EMAIL_DOMAIN || 'clientes.siringo.app';

const USUARIO_RE = /^[a-z0-9._-]{3,30}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function checkEnv() {
  if (!SUPABASE_URL || !ANON || !SERVICE) throw new HttpError(500, 'Faltan variables de entorno en el servidor');
}

/** Llamada a Supabase (la base de la app de clientes) con la service_role. */
async function supa(path, { method = 'GET', body, headers = {} } = {}) {
  const h = { apikey: SERVICE, 'Content-Type': 'application/json', ...headers };
  // Las claves legacy (JWT, "eyJ...") van también como Bearer. Las nuevas (sb_secret_...) NO son JWT
  // y Supabase las rechaza si se mandan como Bearer.
  if (/^eyJ/.test(SERVICE)) h.Authorization = `Bearer ${SERVICE}`;
  const res = await fetch(SUPABASE_URL + path, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

/** Valida el token de sesión y devuelve { user, perfil } (perfil activo). */
async function requireUser(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Sesión requerida');
  const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${token}` } });
  if (!u.ok) throw new HttpError(401, 'Sesión inválida o vencida');
  const user = await u.json();
  const r = await supa(`/rest/v1/perfiles?id=eq.${encodeURIComponent(user.id)}&select=id,rol,activo`);
  if (!r.ok) {
    // No es "cuenta inactiva": el servidor no pudo leer la base (clave equivocada, tabla faltante, etc.)
    console.error('[requireUser] lectura de perfiles falló', r.status, JSON.stringify(r.data));
    throw new HttpError(500, 'El servidor no puede leer la base de datos. Revisá SUPABASE_SERVICE_ROLE_KEY en Vercel (tiene que ser la clave service_role / secret del proyecto de la app de clientes).');
  }
  const perfil = Array.isArray(r.data) ? r.data[0] : null;
  if (!perfil || !perfil.activo) throw new HttpError(403, 'Cuenta inactiva');
  return { user, perfil };
}

async function requireAdmin(req) {
  const { user, perfil } = await requireUser(req);
  if (perfil.rol !== 'admin') throw new HttpError(403, 'Solo el administrador puede hacer esto');
  return user;
}

const limpiarUsuario = (v) => String(v || '').trim().toLowerCase();
const limpiarTexto = (v, max = 80) => String(v || '').trim().slice(0, max);

async function usuarioExiste(usuario, exceptoId) {
  let q = `/rest/v1/perfiles?usuario=eq.${encodeURIComponent(usuario)}&select=id`;
  if (exceptoId) q += `&id=neq.${exceptoId}`;
  const r = await supa(q);
  return r.ok && Array.isArray(r.data) && r.data.length > 0;
}

async function getPerfil(id) {
  const r = await supa(`/rest/v1/perfiles?id=eq.${id}&select=id,rol,usuario`);
  return r.ok && Array.isArray(r.data) ? r.data[0] : null;
}

/** Crea la cuenta de Auth (el trigger crea perfil y tarjeta). Devuelve { id }. */
async function crearCuenta({ usuario, nombre, telefono, password, tonsorClienteId }) {
  const r = await supa('/auth/v1/admin/users', {
    method: 'POST',
    body: {
      email: `${usuario}@${DOMAIN}`,
      password,
      email_confirm: true,
      user_metadata: { usuario, nombre, telefono: telefono || '' },
    },
  });
  if (!r.ok) throw new HttpError(400, (r.data && (r.data.msg || r.data.message)) || 'No se pudo crear el cliente');
  if (tonsorClienteId) {
    const p = await supa(`/rest/v1/perfiles?id=eq.${r.data.id}`, {
      method: 'PATCH', body: { tonsor_cliente_id: String(tonsorClienteId) }, headers: { Prefer: 'return=minimal' },
    });
    if (!p.ok) throw new HttpError(400, 'La cuenta se creó pero no se pudo vincular con TONSOR OS');
  }
  return { id: r.data.id };
}

/** Contraseña legible (sin caracteres confusos). */
function genPassword(len = 8) {
  const c = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += c[crypto.randomInt(c.length)];
  return out;
}

/** "Juan Pérez" -> "juanperez" */
function slugUsuario(nombre) {
  let base = String(nombre || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '').slice(0, 20);
  if (base.length < 3) base = (base + 'cli').slice(0, 20);
  return base;
}

function responder(res, e) {
  const status = e.status || 500;
  res.status(status).json({ error: status === 500 && !(e instanceof HttpError) ? 'Error interno' : e.message });
}

module.exports = {
  HttpError, supa, checkEnv, requireUser, requireAdmin, limpiarUsuario, limpiarTexto,
  usuarioExiste, getPerfil, crearCuenta, genPassword, slugUsuario, responder,
  USUARIO_RE, UUID_RE, DOMAIN,
};
