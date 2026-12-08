/**
 * Backend REAL: Supabase (autenticación + base de datos) y /api/clientes
 * (función serverless de Vercel) para crear/editar/eliminar usuarios.
 * Expone exactamente la misma interfaz que backend-demo.js.
 */
(function () {
  'use strict';

  const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js';

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('No se pudo cargar Supabase. Revisá tu conexión.'));
      document.head.appendChild(s);
    });
  }

  function traducir(msg) {
    const m = String(msg || '');
    if (/JWT|expired|not authenticated|No autenticado/i.test(m)) return 'Tu sesión venció. Volvé a ingresar.';
    if (/Invalid login credentials/i.test(m)) return 'Usuario o contraseña incorrectos';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Sin conexión. Probá de nuevo en unos segundos.';
    if (/rate limit|too many/i.test(m)) return 'Demasiados intentos. Esperá un momento y probá otra vez.';
    if (/New password should be different/i.test(m)) return 'La nueva contraseña debe ser distinta a la actual.';
    if (/Password should be at least/i.test(m)) return 'La contraseña debe tener al menos 6 caracteres';
    return m;
  }

  function err(msg, auth) { const e = new Error(traducir(msg)); if (auth || /sesión venció|Sesión/i.test(e.message)) e.auth = true; return e; }

  async function Backend(cfg) {
    await loadScript(SUPABASE_JS);
    const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });

    const toEmail = (u) => { u = String(u || '').trim().toLowerCase(); return u.includes('@') ? u : `${u}@${cfg.EMAIL_DOMAIN}`; };

    async function rpc(fn, args) {
      const { data, error } = await sb.rpc(fn, args);
      if (error) throw err(error.message, error.code === '42501' || /JWT/i.test(error.message));
      return data;
    }

    async function perfil(id) {
      const { data, error } = await sb.from('perfiles').select('id,usuario,nombre,rol,activo').eq('id', id).maybeSingle();
      if (error) throw err(error.message);
      return data;
    }

    async function api(method, body, query, ruta) {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) throw err('Sesión vencida', true);
      const res = await fetch((ruta || '/api/clientes') + (query || ''), {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: body ? JSON.stringify(body) : undefined,
      });
      let json = {};
      try { json = await res.json(); } catch (e) { /* respuesta vacía */ }
      if (!res.ok) throw err(json.error || 'Error del servidor', res.status === 401);
      return json;
    }

    const apiSync = (body) => api('POST', body, '', '/api/sync');

    return {
      mode: 'supabase',

      async init() {
        const { data: { session } } = await sb.auth.getSession();
        if (!session) return null;
        const p = await perfil(session.user.id);
        if (!p || !p.activo) { await sb.auth.signOut(); return null; }
        return p;
      },

      async signIn(usuario, password) {
        const { data, error } = await sb.auth.signInWithPassword({ email: toEmail(usuario), password });
        if (error) throw err(/banned|ban/i.test(error.message) ? 'Tu cuenta está desactivada. Hablá con tu barbero.' : error.message);
        const p = await perfil(data.user.id);
        if (!p || !p.activo) { await sb.auth.signOut(); throw err('Tu cuenta está desactivada. Hablá con tu barbero.'); }
        return p;
      },

      async signOut() { await sb.auth.signOut(); },

      async cambiarPassword(nueva) {
        const { error } = await sb.auth.updateUser({ password: nueva });
        if (error) throw err(error.message);
      },

      miTarjeta: () => rpc('mi_tarjeta'),

      // Puente con TONSOR OS (cliente: solo su tarjeta)
      sincronizar: () => apiSync({ modo: 'yo' }),

      admin: {
        listar: () => rpc('admin_listar_clientes'),
        historial: (id) => rpc('admin_historial', { p_cliente: id }),
        sello: (id, nota) => rpc('admin_agregar_sello', { p_cliente: id, p_nota: nota || null }),
        quitarSello: (id, nota) => rpc('admin_quitar_sello', { p_cliente: id, p_nota: nota || null }),
        canjear: (id, nota) => rpc('admin_canjear_premio', { p_cliente: id, p_nota: nota || null }),
        crear: (datos) => api('POST', datos),
        editar: (id, cambios) => api('PATCH', { id, ...cambios }),
        eliminar: (id) => api('DELETE', null, `?id=${encodeURIComponent(id)}`),
        // Puente con TONSOR OS
        sincronizarTodo: () => apiSync({ modo: 'todo' }),
        importables: () => apiSync({ modo: 'importables' }),
        importar: (ids) => apiSync({ modo: 'importar', ids }),
      },

      reiniciarDemo() {},
    };
  }

  window.SiringoSupabaseBackend = Backend;
})();
