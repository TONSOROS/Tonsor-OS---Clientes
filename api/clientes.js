/**
 * Siringo Barber Clientes · Función serverless (Vercel)
 * Crea, edita y elimina clientes. Usa la service_role key SOLO acá (servidor).
 *
 * Seguridad: cada llamada exige un token de sesión válido y que ese usuario
 * sea administrador activo en la tabla perfiles.
 */
const {
  HttpError, supa, checkEnv, requireAdmin, limpiarUsuario, limpiarTexto,
  usuarioExiste, getPerfil, crearCuenta, responder, USUARIO_RE, UUID_RE, DOMAIN,
} = require('./_lib');

async function crear(body) {
  const usuario = limpiarUsuario(body.usuario);
  const nombre = limpiarTexto(body.nombre);
  const telefono = limpiarTexto(body.telefono, 30);
  const password = String(body.password || '');

  if (!nombre) throw new HttpError(400, 'Falta el nombre');
  if (!USUARIO_RE.test(usuario)) throw new HttpError(400, 'Usuario inválido (3-30 caracteres: letras, números, . _ -)');
  if (password.length < 6) throw new HttpError(400, 'La contraseña debe tener al menos 6 caracteres');
  if (await usuarioExiste(usuario)) throw new HttpError(409, 'Ese usuario ya existe');

  return crearCuenta({ usuario, nombre, telefono, password });
}

async function editar(body) {
  const id = String(body.id || '');
  if (!UUID_RE.test(id)) throw new HttpError(400, 'Id inválido');
  const actual = await getPerfil(id);
  if (!actual) throw new HttpError(404, 'Cliente inexistente');

  const perfilPatch = {};
  const authPatch = {};

  if (body.nombre !== undefined) {
    const nombre = limpiarTexto(body.nombre);
    if (!nombre) throw new HttpError(400, 'El nombre no puede quedar vacío');
    perfilPatch.nombre = nombre;
  }
  if (body.telefono !== undefined) perfilPatch.telefono = limpiarTexto(body.telefono, 30) || null;

  if (body.usuario !== undefined) {
    const usuario = limpiarUsuario(body.usuario);
    if (usuario !== actual.usuario) {
      if (!USUARIO_RE.test(usuario)) throw new HttpError(400, 'Usuario inválido');
      if (await usuarioExiste(usuario, id)) throw new HttpError(409, 'Ese usuario ya existe');
      perfilPatch.usuario = usuario;
      authPatch.email = `${usuario}@${DOMAIN}`;
      authPatch.email_confirm = true;
    }
  }
  if (body.password) {
    if (String(body.password).length < 6) throw new HttpError(400, 'La contraseña debe tener al menos 6 caracteres');
    authPatch.password = String(body.password);
  }
  if (body.activo !== undefined) {
    if (actual.rol === 'admin') throw new HttpError(400, 'No se puede desactivar a un administrador');
    perfilPatch.activo = !!body.activo;
    authPatch.ban_duration = body.activo ? 'none' : '876000h'; // bloquea el inicio de sesión
  }

  if (Object.keys(authPatch).length) {
    const r = await supa(`/auth/v1/admin/users/${id}`, { method: 'PUT', body: authPatch });
    if (!r.ok) throw new HttpError(400, (r.data && (r.data.msg || r.data.message)) || 'No se pudo actualizar la cuenta');
  }
  if (Object.keys(perfilPatch).length) {
    const r = await supa(`/rest/v1/perfiles?id=eq.${id}`, {
      method: 'PATCH', body: perfilPatch, headers: { Prefer: 'return=minimal' },
    });
    if (!r.ok) throw new HttpError(400, 'No se pudo actualizar el perfil');
  }
  return { ok: true };
}

async function eliminar(id) {
  if (!UUID_RE.test(String(id || ''))) throw new HttpError(400, 'Id inválido');
  const actual = await getPerfil(id);
  if (!actual) throw new HttpError(404, 'Cliente inexistente');
  if (actual.rol === 'admin') throw new HttpError(400, 'No se puede eliminar a un administrador');
  // Borra auth.users → cascada a perfiles, tarjetas y movimientos
  const r = await supa(`/auth/v1/admin/users/${id}`, { method: 'DELETE' });
  if (!r.ok) throw new HttpError(400, 'No se pudo eliminar el cliente');
  return { ok: true };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    checkEnv();
    const admin = await requireAdmin(req);
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});

    let out;
    switch (req.method) {
      case 'POST':   out = await crear(body); break;
      case 'PATCH':  out = await editar(body); break;
      case 'DELETE': {
        const id = (req.query && req.query.id) || body.id;
        if (id === admin.id) throw new HttpError(400, 'No podés eliminarte a vos mismo');
        out = await eliminar(id);
        break;
      }
      default:
        res.setHeader('Allow', 'POST, PATCH, DELETE');
        throw new HttpError(405, 'Método no permitido');
    }
    res.status(200).json(out);
  } catch (e) {
    responder(res, e);
  }
};
