/**
 * Backend DEMO: replica la lógica de supabase/schema.sql usando localStorage.
 * Sirve para probar la app sin configurar nada. NO es seguro (los datos viven
 * en el navegador): en producción se usa backend-supabase.js.
 */
(function () {
  'use strict';

  const DB_KEY = 'siringo_demo_db_v1';
  const SES_KEY = 'siringo_demo_session_v1';
  const META = 9; // cortes pagos; el 10° es gratis

  const fail = (m) => { throw new Error(m); };
  const delay = (ms = 140) => new Promise((r) => setTimeout(r, ms));
  const uid = () => 'd' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const dias = (n, h = 12) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(h, Math.floor(Math.random() * 59), 0, 0); return d.toISOString(); };

  function seed() {
    const db = { perfiles: [], tarjetas: [], movs: [], seq: 1 };
    const perfil = (usuario, password, nombre, rol, telefono) => {
      const p = { id: uid(), usuario, password, nombre, rol, telefono: telefono || '', activo: true, creado_en: dias(120) };
      db.perfiles.push(p); return p;
    };
    const tarjeta = (cid, sellos, estado) => {
      const t = { id: uid(), cliente_id: cid, sellos, estado, creada_en: dias(90), completada_en: null, canjeada_en: null };
      db.tarjetas.push(t); return t;
    };
    const mov = (cid, t, tipo, despues, ago, nota) =>
      db.movs.push({ id: db.seq++, cliente_id: cid, tarjeta_id: t.id, tipo, sellos_despues: despues, nota: nota || null, anulado: false, creado_en: dias(ago) });

    perfil('admin', 'admin1234', 'Siringo', 'admin');

    const juan = perfil('juan', 'juan1234', 'Juan Pérez', 'cliente', '1155550101');
    const tj = tarjeta(juan.id, 7, 'en_curso');
    [75, 61, 48, 33, 20, 9, 2].forEach((ago, i) => mov(juan.id, tj, 'sello_agregado', i + 1, ago));

    const maria = perfil('maria', 'maria1234', 'María González', 'cliente', '1155550102');
    const tm = tarjeta(maria.id, 9, 'completa');
    [88, 74, 66, 55, 47, 38, 29, 21, 12, 4].forEach((ago, i) => mov(maria.id, tm, 'sello_agregado', i + 1, ago));
    tm.completada_en = dias(4);

    const pedro = perfil('pedro', 'pedro1234', 'Pedro Álvarez', 'cliente');
    const tp = tarjeta(pedro.id, 3, 'en_curso');
    [40, 22, 6].forEach((ago, i) => mov(pedro.id, tp, 'sello_agregado', i + 1, ago));

    const lucas = perfil('lucas', 'lucas1234', 'Lucas Romero', 'cliente', '1155550104');
    const old = tarjeta(lucas.id, 9, 'canjeada');
    old.canjeada_en = dias(30);
    [150, 130, 118, 104, 92, 80, 71, 60, 49].forEach((ago, i) => mov(lucas.id, old, 'sello_agregado', i + 1, ago));
    mov(lucas.id, old, 'premio_canjeado', 9, 30);
    const nueva = tarjeta(lucas.id, 1, 'en_curso');
    mov(lucas.id, nueva, 'sello_agregado', 1, 11);

    perfil('nico', 'nico1234', 'Nicolás Ibarra', 'cliente');
    tarjeta(db.perfiles[db.perfiles.length - 1].id, 0, 'en_curso');
    return db;
  }

  function DemoBackend() {
    let db;
    try { db = JSON.parse(localStorage.getItem(DB_KEY) || 'null'); } catch (e) { db = null; }
    if (!db || !db.perfiles) { db = seed(); save(); }

    function save() { try { localStorage.setItem(DB_KEY, JSON.stringify(db)); } catch (e) { /* sin storage */ } }
    function getSession() { try { return localStorage.getItem(SES_KEY); } catch (e) { return null; } }
    function setSession(id) { try { id ? localStorage.setItem(SES_KEY, id) : localStorage.removeItem(SES_KEY); } catch (e) { /* noop */ } }

    const me = () => {
      const p = db.perfiles.find((x) => x.id === getSession());
      return p && p.activo ? p : null;
    };
    const publicPerfil = (p) => ({ id: p.id, usuario: p.usuario, nombre: p.nombre, rol: p.rol });
    const requireAdmin = () => { const p = me(); if (!p || p.rol !== 'admin') fail('No autorizado'); return p; };
    const clienteOrFail = (id) => { const p = db.perfiles.find((x) => x.id === id && x.rol === 'cliente'); if (!p) fail('Cliente inexistente'); return p; };

    function tarjetaActiva(cid) {
      let t = db.tarjetas.find((x) => x.cliente_id === cid && (x.estado === 'en_curso' || x.estado === 'completa'));
      if (!t) { t = { id: uid(), cliente_id: cid, sellos: 0, estado: 'en_curso', creada_en: new Date().toISOString(), completada_en: null, canjeada_en: null }; db.tarjetas.push(t); }
      return t;
    }
    const validos = (cid) => db.movs.filter((m) => m.cliente_id === cid && m.tipo === 'sello_agregado' && !m.anulado);
    const byDateDesc = (a, b) => (a.creado_en < b.creado_en ? 1 : a.creado_en > b.creado_en ? -1 : b.id - a.id);
    const pushMov = (cid, t, tipo, despues, nota) =>
      db.movs.push({ id: db.seq++, cliente_id: cid, tarjeta_id: t.id, tipo, sellos_despues: despues, nota: (nota || '').trim() || null, anulado: false, creado_en: new Date().toISOString() });

    function resumen(p) {
      const t = db.tarjetas.find((x) => x.cliente_id === p.id && (x.estado === 'en_curso' || x.estado === 'completa'));
      const v = validos(p.id).sort(byDateDesc);
      return {
        id: p.id, usuario: p.usuario, nombre: p.nombre, telefono: p.telefono || null, activo: p.activo, creado_en: p.creado_en,
        sellos: t ? t.sellos : 0, estado: t ? t.estado : 'en_curso',
        total_cortes: v.length, ultimo_corte: v[0] ? v[0].creado_en : null,
        premios_canjeados: db.movs.filter((m) => m.cliente_id === p.id && m.tipo === 'premio_canjeado').length,
      };
    }

    return {
      mode: 'demo',

      async init() { await delay(80); const p = me(); return p ? publicPerfil(p) : null; },

      async signIn(usuario, password) {
        await delay(260);
        const u = String(usuario || '').trim().toLowerCase();
        const p = db.perfiles.find((x) => x.usuario === u);
        if (!p || p.password !== password) fail('Usuario o contraseña incorrectos');
        if (!p.activo) fail('Tu cuenta está desactivada. Hablá con tu barbero.');
        setSession(p.id);
        return publicPerfil(p);
      },

      async signOut() { setSession(null); },

      async cambiarPassword(nueva) {
        await delay();
        const p = me(); if (!p) { const e = new Error('Sesión vencida'); e.auth = true; throw e; }
        if (String(nueva).length < 6) fail('La contraseña debe tener al menos 6 caracteres');
        p.password = nueva; save();
      },

      async miTarjeta() {
        await delay();
        const p = me(); if (!p) { const e = new Error('Sesión vencida'); e.auth = true; throw e; }
        const t = db.tarjetas.find((x) => x.cliente_id === p.id && (x.estado === 'en_curso' || x.estado === 'completa'));
        const v = validos(p.id).sort(byDateDesc);
        const fechas = t ? db.movs.filter((m) => m.tarjeta_id === t.id && m.tipo === 'sello_agregado' && !m.anulado).sort((a, b) => a.id - b.id).map((m) => m.creado_en) : [];
        return {
          perfil: { usuario: p.usuario, nombre: p.nombre },
          sellos: t ? t.sellos : 0, estado: t ? t.estado : 'en_curso', fechas,
          total_cortes: v.length, ultimo_corte: v[0] ? v[0].creado_en : null,
          premios_canjeados: db.movs.filter((m) => m.cliente_id === p.id && m.tipo === 'premio_canjeado').length,
          historial: db.movs.filter((m) => m.cliente_id === p.id).sort(byDateDesc).slice(0, 30)
            .map((m) => ({ tipo: m.tipo, creado_en: m.creado_en, anulado: m.anulado, sellos_despues: m.sellos_despues })),
        };
      },

      admin: {
        async listar() {
          await delay(); requireAdmin();
          return db.perfiles.filter((p) => p.rol === 'cliente').map(resumen).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
        },

        async historial(id) {
          await delay(100); requireAdmin();
          return db.movs.filter((m) => m.cliente_id === id).sort(byDateDesc).slice(0, 100)
            .map((m) => ({ id: m.id, tipo: m.tipo, creado_en: m.creado_en, nota: m.nota, anulado: m.anulado, sellos_despues: m.sellos_despues }));
        },

        async crear({ nombre, usuario, password, telefono }) {
          await delay(); requireAdmin();
          usuario = String(usuario || '').trim().toLowerCase();
          if (!String(nombre || '').trim()) fail('Falta el nombre');
          if (!/^[a-z0-9._-]{3,30}$/.test(usuario)) fail('Usuario inválido (3-30 caracteres: letras, números, . _ -)');
          if (String(password || '').length < 6) fail('La contraseña debe tener al menos 6 caracteres');
          if (db.perfiles.some((p) => p.usuario === usuario)) fail('Ese usuario ya existe');
          const p = { id: uid(), usuario, password, nombre: nombre.trim(), telefono: (telefono || '').trim(), rol: 'cliente', activo: true, creado_en: new Date().toISOString() };
          db.perfiles.push(p); tarjetaActiva(p.id); save();
          return { id: p.id };
        },

        async editar(id, cambios) {
          await delay(); requireAdmin();
          const p = clienteOrFail(id);
          if (cambios.nombre !== undefined) { if (!cambios.nombre.trim()) fail('El nombre no puede quedar vacío'); p.nombre = cambios.nombre.trim(); }
          if (cambios.telefono !== undefined) p.telefono = (cambios.telefono || '').trim();
          if (cambios.usuario !== undefined) {
            const u = cambios.usuario.trim().toLowerCase();
            if (u !== p.usuario) {
              if (!/^[a-z0-9._-]{3,30}$/.test(u)) fail('Usuario inválido');
              if (db.perfiles.some((x) => x.usuario === u && x.id !== id)) fail('Ese usuario ya existe');
              p.usuario = u;
            }
          }
          if (cambios.password) { if (cambios.password.length < 6) fail('La contraseña debe tener al menos 6 caracteres'); p.password = cambios.password; }
          if (cambios.activo !== undefined) p.activo = !!cambios.activo;
          save();
          return { ok: true };
        },

        async eliminar(id) {
          await delay(); requireAdmin(); clienteOrFail(id);
          db.perfiles = db.perfiles.filter((p) => p.id !== id);
          db.tarjetas = db.tarjetas.filter((t) => t.cliente_id !== id);
          db.movs = db.movs.filter((m) => m.cliente_id !== id);
          save();
          return { ok: true };
        },

        async sello(id, nota) {
          await delay(); requireAdmin();
          const p = clienteOrFail(id); if (!p.activo) fail('Cliente inexistente o inactivo');
          const t = tarjetaActiva(id);
          if (t.estado === 'completa') fail('La tarjeta ya está completa. Marcá el premio como utilizado para empezar una nueva.');
          t.sellos += 1;
          if (t.sellos >= META) { t.estado = 'completa'; t.completada_en = new Date().toISOString(); }
          pushMov(id, t, 'sello_agregado', t.sellos, nota); save();
          return { sellos: t.sellos, estado: t.estado };
        },

        async quitarSello(id, nota) {
          await delay(); requireAdmin(); clienteOrFail(id);
          const t = tarjetaActiva(id);
          if (t.sellos <= 0) fail('La tarjeta actual no tiene sellos para quitar.');
          t.sellos -= 1; t.estado = 'en_curso'; t.completada_en = null;
          const ult = db.movs.filter((m) => m.tarjeta_id === t.id && m.tipo === 'sello_agregado' && !m.anulado).sort(byDateDesc)[0];
          if (ult) ult.anulado = true;
          pushMov(id, t, 'sello_quitado', t.sellos, nota); save();
          return { sellos: t.sellos, estado: t.estado };
        },

        async canjear(id, nota) {
          await delay(); requireAdmin(); clienteOrFail(id);
          const t = tarjetaActiva(id);
          if (t.estado !== 'completa') fail('La tarjeta todavía no está completa.');
          t.estado = 'canjeada'; t.canjeada_en = new Date().toISOString();
          pushMov(id, t, 'premio_canjeado', t.sellos, nota);
          tarjetaActiva(id); save();
          return { sellos: 0, estado: 'en_curso' };
        },
      },

      reiniciarDemo() { try { localStorage.removeItem(DB_KEY); localStorage.removeItem(SES_KEY); } catch (e) { /* noop */ } },
    };
  }

  window.SiringoDemoBackend = DemoBackend;
})();
