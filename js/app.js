/**
 * Siringo Barber Clientes · App
 * Vista cliente (tarjeta de 5 cortes + 1 gratis) + panel administrativo.
 * La seguridad real está en Supabase (RLS + funciones); esta capa solo
 * muestra u oculta pantallas según el rol que devuelve el servidor.
 */
(function () {
  'use strict';

  // iOS: sin zoom por pellizco ni por doble toque (el CSS y el viewport cubren el resto)
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault()));
  let ultimoToque = 0;
  document.addEventListener('touchend', (e) => {
    const ahora = Date.now();
    if (ahora - ultimoToque < 350 && !(e.target.closest && e.target.closest('input, textarea, select'))) e.preventDefault();
    ultimoToque = ahora;
  }, { passive: false });

  const CFG = Object.assign({ EMAIL_DOMAIN: 'clientes.siringo.app' }, window.SIRINGO_CONFIG || {});
  const META = 6;                 // casilleros de la tarjeta (el último es el regalo); fijo, igual que en la base de datos
  const PAGOS = META - 1;         // cortes pagos que hacen falta: el siguiente es GRATIS
  const USA_SUPABASE = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);

  const puente = () => !!(CFG.TONSOR_PUENTE && B && B.mode === 'supabase');
  let B = null; // backend
  const S = { user: null, card: null, clientes: [], q: '', tab: 'todos', detalleId: null, fresh: true, cardLoadedAt: 0 };

  /* ───────────── utilidades ───────────── */
  const $ = (s, r = document) => r.querySelector(s);
  const app = () => $('#app');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const ICONS = {
    blade: '<path d="M5 8l3-3h8l3 3v8l-3 3H8l-3-3z"/><rect x="9" y="10.5" width="6" height="3" rx="1.5"/>',
    gift: '<polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
    minus: '<line x1="5" y1="12" x2="19" y2="12"/>',
    x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
    key: '<path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/>',
    trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-2 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
    edit: '<path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>',
    eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    refresh: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
    chat: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
    dice: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1"/><circle cx="15.5" cy="8.5" r="1"/><circle cx="8.5" cy="15.5" r="1"/><circle cx="15.5" cy="15.5" r="1"/><circle cx="12" cy="12" r="1"/>',
    userplus: '<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  };
  const ico = (n, cls) => `<svg class="ico${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;

  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const dd = (n) => String(n).padStart(2, '0');
  const fmtFecha = (iso) => { if (!iso) return '—'; const d = new Date(iso); return `${d.getDate()} ${MESES[d.getMonth()]} ${d.getFullYear()}`; };
  const fmtCorta = (iso) => { const d = new Date(iso); return `${dd(d.getDate())}/${dd(d.getMonth() + 1)}`; };
  const fmtHora = (iso) => { const d = new Date(iso); return `${dd(d.getHours())}:${dd(d.getMinutes())}`; };
  function hace(iso) {
    if (!iso) return '';
    const a = new Date(); a.setHours(0, 0, 0, 0);
    const b = new Date(iso); b.setHours(0, 0, 0, 0);
    const d = Math.round((a - b) / 86400000);
    if (d <= 0) return 'hoy';
    if (d === 1) return 'ayer';
    if (d < 30) return `hace ${d} días`;
    const m = Math.floor(d / 30);
    if (m < 12) return `hace ${m} ${m === 1 ? 'mes' : 'meses'}`;
    const y = Math.floor(d / 365);
    return `hace ${y} ${y === 1 ? 'año' : 'años'}`;
  }
  const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;

  /* ───────────── toast / sheet / diálogo ───────────── */
  function toast(msg, type, opts) {
    opts = opts || {};
    const root = $('#toast-root');
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.innerHTML = `<span>${esc(msg)}</span>`;
    let timer;
    const quitar = () => { clearTimeout(timer); el.classList.add('out'); setTimeout(() => el.remove(), 250); };
    if (opts.undo) {
      const b = document.createElement('button');
      b.textContent = 'Deshacer';
      b.addEventListener('click', () => { quitar(); opts.undo(); });
      el.appendChild(b);
    }
    root.appendChild(el);
    timer = setTimeout(quitar, opts.undo ? 6500 : 3800);
  }

  let sheetEl = null, overlayEl = null, lastFocus = null;
  function openSheet(html) {
    if (sheetEl) { sheetEl.innerHTML = html; return sheetEl; }
    lastFocus = document.activeElement;
    const root = $('#sheet-root');
    overlayEl = document.createElement('div'); overlayEl.className = 'overlay'; overlayEl.dataset.action = 'cerrar';
    sheetEl = document.createElement('div'); sheetEl.className = 'sheet'; sheetEl.setAttribute('role', 'dialog'); sheetEl.setAttribute('aria-modal', 'true'); sheetEl.tabIndex = -1;
    sheetEl.style.outline = 'none';
    sheetEl.innerHTML = html;
    root.append(overlayEl, sheetEl);
    document.body.classList.add('noscroll');
    requestAnimationFrame(() => requestAnimationFrame(() => { overlayEl.classList.add('open'); sheetEl.classList.add('open'); }));
    return sheetEl;
  }
  function closeSheet() {
    if (!sheetEl) return;
    const s = sheetEl, o = overlayEl;
    sheetEl = overlayEl = null; S.detalleId = null; S.credsTxt = '';
    s.classList.remove('open'); o.classList.remove('open');
    document.body.classList.remove('noscroll');
    setTimeout(() => { s.remove(); o.remove(); }, 300);
    if (lastFocus && lastFocus.focus) try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* noop */ }
  }
  const focusFirst = (sel) => { if (window.matchMedia('(hover: hover)').matches) { const i = sheetEl && $(sel, sheetEl); if (i) i.focus(); } };

  function confirmar({ titulo, texto, ok, peligro }) {
    return new Promise((resolve) => {
      const root = $('#dialog-root');
      const w = document.createElement('div');
      w.className = 'dialog-wrap';
      w.innerHTML = `<div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dlg-t">
        <h3 id="dlg-t">${esc(titulo)}</h3><p>${esc(texto)}</p>
        <div class="row"><button class="btn btn-ghost" data-r="0">Cancelar</button>
        <button class="btn ${peligro ? 'btn-danger' : 'btn-purple'}" data-r="1">${esc(ok || 'Confirmar')}</button></div></div>`;
      const fin = (v) => { document.removeEventListener('keydown', onKey, true); w.remove(); resolve(v); };
      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); fin(false); } };
      w.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) fin(b.dataset.r === '1'); else if (e.target === w) fin(false); });
      document.addEventListener('keydown', onKey, true);
      root.appendChild(w);
      $('[data-r="0"]', w).focus();
    });
  }

  async function busy(btn, fn) {
    if (btn) btn.classList.add('is-busy');
    try { return await fn(); } finally { if (btn) btn.classList.remove('is-busy'); }
  }
  function falla(e) {
    if (e && e.auth) { toast(e.message || 'Tu sesión venció', 'error'); logout(true); return; }
    toast((e && e.message) || 'Algo salió mal', 'error');
  }

  async function copiar(texto) {
    try { await navigator.clipboard.writeText(texto); return true; } catch (e) {
      try { const t = document.createElement('textarea'); t.value = texto; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok; } catch (e2) { return false; }
    }
  }
  function waLink(tel, texto) {
    let d = String(tel || '').replace(/\D/g, '');
    if (!d) return null;
    if (d.startsWith('00')) d = d.slice(2);
    if (d.startsWith('0')) d = d.slice(1);
    if (d.length === 10) d = '549' + d; // celular argentino sin código de país
    return `https://wa.me/${d}?text=${encodeURIComponent(texto)}`;
  }
  function genPass(len) {
    const c = 'abcdefghjkmnpqrstuvwxyz23456789'; // sin caracteres confusos (0/o, 1/l/i)
    const a = new Uint32Array(len || 8); crypto.getRandomValues(a);
    return Array.from(a, (n) => c[n % c.length]).join('');
  }
  function sugerirUsuario(nombre) {
    let base = norm(nombre).replace(/[^a-z0-9]/g, '').slice(0, 20) || 'cliente';
    if (base.length < 3) base += 'cli';
    let u = base, i = 2;
    const usados = new Set(S.clientes.map((c) => c.usuario));
    while (usados.has(u)) u = base + i++;
    return u;
  }
  const inicial = (n) => (String(n || '?').trim()[0] || '?').toUpperCase();

  /* ───────────── puente con TONSOR OS ───────────── */
  async function sincronizar(silencioso) {
    if (!puente()) return null;
    try {
      const f = S.user && S.user.rol === 'admin' ? B.admin.sincronizarTodo() : B.sincronizar();
      return await Promise.race([f, new Promise((_, rej) => setTimeout(() => rej(new Error('TONSOR OS tardó demasiado en responder')), 12000))]);
    } catch (e) {
      if (e.auth) throw e;
      if (!silencioso) toast('No se pudo sincronizar con TONSOR OS: ' + e.message, 'error');
      return null;
    }
  }
  function avisoSync(s) {
    if (!s || !S.user || S.user.rol !== 'admin') return;
    if (s.nuevos > 0) toast(`${s.nuevos === 1 ? '+1 corte traído' : '+' + s.nuevos + ' cortes traídos'} de TONSOR OS`, 'success');
    else if (s.canjes > 0) toast(`${plural(s.canjes, 'corte gratis detectado', 'cortes gratis detectados')} en TONSOR OS`, 'success');
    if (s.pendientes > 0) setTimeout(() => toast(`${plural(s.pendientes, 'corte pago espera', 'cortes pagos esperan')} que marques el premio como utilizado`), s.nuevos > 0 ? 1400 : 0);
  }

  /* ───────────── pantallas comunes ───────────── */
  const ribbon = () => (B && B.mode === 'demo' ? '<div class="demo-ribbon">Modo demo · los datos viven solo en este navegador</div>' : '');
  const topbar = (extra, acciones) => `<header class="topbar"><div class="brand-mini"><img class="logo" src="/logo.png" alt="Siringo Barber" width="59" height="48">${extra || ''}</div><div class="top-actions">${acciones}</div></header>`;

  function renderLogin(error) {
    S.user = null; S.card = null; S.clientes = [];
    const demo = B.mode === 'demo' ? `<div class="demo-box"><b>Modo demo</b>Tocá un usuario para probar:<div class="chips">
      <button type="button" data-action="demo-fill" data-u="juan" data-p="juan1234">Cliente · juan</button>
      <button type="button" data-action="demo-fill" data-u="maria" data-p="maria1234">Cliente con premio · maria</button>
      <button type="button" data-action="demo-fill" data-u="admin" data-p="admin1234">Administrador · admin</button></div>
      <a href="#" class="reset" data-action="demo-reset">Reiniciar datos de prueba</a></div>` : '';
    app().innerHTML = `${ribbon()}
    <main class="login-shell">
      <div class="login-orb o1"></div><div class="login-orb o2"></div><div class="login-orb o3"></div>
      <div class="scan" style="top:20%"></div><div class="scan s2" style="top:60%"></div>
      <section class="login-card">
        <img class="brand-logo" src="/logo.png" alt="" width="490" height="401">
        <h1 class="sr-only">Siringo Barber</h1>
        ${promo()}
        <p class="brand-sub">Tu tarjeta de fidelidad: 5 cortes y el 6° es <b style="color:var(--purple3)">GRATIS</b>.</p>
        <form data-form="login" novalidate>
          <div class="field"><label class="lbl" for="usuario">Usuario</label>
            <input id="usuario" name="username" type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="tu usuario" required></div>
          <div class="field"><label class="lbl" for="clave">Contraseña</label>
            <div class="input-wrap"><input id="clave" name="password" type="password" autocomplete="current-password" placeholder="••••••••" required>
            <button type="button" class="icon-btn" data-action="ver-clave" aria-label="Mostrar contraseña">${ico('eye')}</button></div></div>
          <div class="form-error" id="login-error" role="alert">${esc(error || '')}</div>
          <button class="btn btn-purple btn-block" type="submit" id="login-btn">Ingresar</button>
        </form>
        <p class="login-foot">¿No tenés usuario? Pedíselo a tu barbero.</p>
        ${demo}
      </section>
    </main>`;
  }

  async function login(form) {
    const u = form.username.value.trim(), p = form.password.value;
    const errBox = $('#login-error');
    errBox.textContent = '';
    if (!u || !p) { errBox.textContent = 'Completá usuario y contraseña'; return; }
    const btn = $('#login-btn');
    btn.disabled = true; btn.innerHTML = '<span class="spinner sm"></span> Ingresando';
    try {
      S.user = await B.signIn(u, p);
      await entrar();
    } catch (e) {
      btn.disabled = false; btn.textContent = 'Ingresar';
      errBox.textContent = e.message || 'No se pudo ingresar';
      errBox.style.animation = 'none'; void errBox.offsetWidth; errBox.style.animation = '';
    }
  }

  async function logout(silencioso) {
    try { await B.signOut(); } catch (e) { /* noop */ }
    closeSheet();
    renderLogin();
    if (!silencioso) toast('Sesión cerrada');
  }

  async function entrar() {
    app().innerHTML = '<div class="splash"><div class="spinner"></div></div>';
    if (S.user.rol === 'admin') { S.tab = 'todos'; S.q = ''; S.fresh = true; const s = await sincronizar(false); await cargarClientes(); renderAdmin(); avisoSync(s); }
    else { await sincronizar(true); S.card = await B.miTarjeta(); S.cardLoadedAt = Date.now(); renderCliente(true); }
    window.scrollTo(0, 0);
  }

  /* ───────────── VISTA CLIENTE ───────────── */
  function histItem(m, admin) {
    let icon = 'blade', cls = '', t = 'Corte registrado', s = `Sello ${m.sellos_despues}/${PAGOS}`;
    if (m.tipo === 'sello_agregado' && m.anulado) { t = 'Corte anulado'; s = 'Corregido por el barbero'; cls = 'r'; icon = 'x'; }
    else if (m.tipo === 'sello_quitado') { icon = 'minus'; cls = 'r'; t = 'Sello quitado'; s = 'Corrección'; }
    else if (m.tipo === 'premio_canjeado') { icon = 'gift'; cls = 'g'; t = 'Corte gratis utilizado'; s = 'Tarjeta completada'; }
    if (admin && m.origen === 'tonsor') s += ' · desde TONSOR';
    return `<li class="${m.anulado ? 'void' : ''}"><span class="hi ${cls}">${ico(icon)}</span>
      <div class="ht"><b>${t}</b><small>${s}</small>${admin && m.nota ? `<span class="nt">“${esc(m.nota)}”</span>` : ''}</div>
      <div class="hd">${fmtFecha(m.creado_en)}<br>${fmtHora(m.creado_en)}</div></li>`;
  }

  const PROMO = 'Llevando a un amigo nuevo en la barberia, la tarifa vale x2 para ambos';
  function promo() {
    return `<aside class="promo" aria-label="Promoción"><span class="promo-x2" aria-hidden="true">x2</span>
      <div class="promo-t"><b>¡Traé a un amigo!</b><span>${PROMO}.</span></div></aside>`;
  }

  function renderCliente(animar) {
    const d = S.card, completa = d.estado === 'completa';
    const sellos = Math.min(d.sellos, PAGOS);
    const faltan = Math.max(0, PAGOS - sellos);
    let stamps = '';
    for (let i = 0; i < META; i++) {
      if (i === META - 1) { // último casillero: el regalo (corte GRATIS)
        stamps += `<div class="stamp-cell" role="listitem"><div class="stamp gift${completa ? ' on' : ''}" style="--i:${i}" aria-label="Corte gratis">${ico('gift')}</div><span class="stamp-date gift-lbl">${completa ? '¡Gratis!' : 'Gratis'}</span></div>`;
        continue;
      }
      const on = i < sellos;
      stamps += `<div class="stamp-cell" role="listitem"><div class="stamp${on ? ' on' : ''}" style="--i:${i}">${on ? ico('blade') : i + 1}</div><span class="stamp-date">${on && d.fechas[i] ? fmtCorta(d.fechas[i]) : ''}</span></div>`;
    }
    const badge = completa ? '<span class="badge badge-green">Premio disponible</span>'
      : sellos === 0 ? '<span class="badge badge-gray">Tarjeta nueva</span>' : '<span class="badge badge-purple">En curso</span>';
    const msg = completa ? '¡Ya ganaste tu corte GRATIS! Mostrá esta pantalla en tu próxima visita.'
      : sellos === 0 ? 'Empezá a sumar: cada corte es un sello.'
        : faltan === 1 ? '¡Te falta 1 corte para tu corte GRATIS!' : `Te faltan ${faltan} cortes para tu corte GRATIS.`;
    const nombre = (d.perfil.nombre || '').split(' ')[0];

    app().innerHTML = `${ribbon()}<div class="client">
      ${topbar('', `<button class="icon-btn" data-action="refrescar" aria-label="Actualizar" title="Actualizar">${ico('refresh')}</button>
        <button class="icon-btn" data-action="cambiar-clave" aria-label="Cambiar contraseña" title="Cambiar contraseña">${ico('key')}</button>
        <button class="icon-btn" data-action="salir" aria-label="Cerrar sesión" title="Cerrar sesión">${ico('logout')}</button>`)}
      <div class="client-body">
        <div class="hello"><div class="eyebrow">Tu tarjeta de fidelidad</div><h1>Hola, ${esc(nombre)}</h1></div>
        <section class="loyal${completa ? ' done' : ''}" aria-label="Tarjeta de fidelidad">
          <div class="wm">${ico('blade')}</div>
          <div class="loyal-head"><div><div class="t1">Siringo Barber</div><div class="t2">5 cortes + 1 gratis</div></div>${badge}</div>
          <div class="counter"><span class="n" id="count" aria-label="${sellos} de ${PAGOS} cortes">${animar && !reduced() ? 0 : sellos}</span><span class="of">/ ${PAGOS}</span></div>
          <div class="counter-lbl">Cortes en esta tarjeta</div>
          <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${PAGOS}" aria-valuenow="${sellos}"><i id="bar-fill"></i></div>
          <div class="stamps" role="list" aria-label="Sellos">${stamps}</div>
          <div class="reward${completa ? ' unlocked' : ''}"><span class="rico">${ico(completa ? 'gift' : 'lock')}</span>
            <div><b>Corte GRATIS</b><small>${esc(msg)}</small></div></div>
        </section>
        ${promo()}
        <div class="tiles">
          <div class="tile"><div class="v">${d.total_cortes}</div><div class="l">Cortes acumulados</div></div>
          <div class="tile"><div class="v sm">${d.ultimo_corte ? fmtFecha(d.ultimo_corte) : '—'}</div><div class="l">Último corte</div>${d.ultimo_corte ? `<div class="s">${hace(d.ultimo_corte)}</div>` : ''}</div>
          <div class="tile"><div class="v">${d.premios_canjeados}</div><div class="l">Premios usados</div></div>
        </div>
        <h2 class="section-title">Movimientos</h2>
        ${d.historial.length ? `<ul class="hist">${d.historial.map((m) => histItem(m, false)).join('')}</ul>` : '<div class="empty">Todavía no tenés movimientos. ¡Tu primer corte suma el primer sello!</div>'}
        <p class="fine">Los sellos los carga tu barbero después de cada corte. Si ves algún error, avisale.</p>
      </div></div>`;

    requestAnimationFrame(() => requestAnimationFrame(() => { const b = $('#bar-fill'); if (b) b.style.width = (sellos / PAGOS * 100) + '%'; }));
    if (animar && !reduced() && sellos > 0) {
      const el = $('#count'), t0 = performance.now(), dur = 700 + sellos * 60;
      (function tick(t) { const k = Math.min(1, (t - t0) / dur); el.textContent = Math.round(sellos * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(tick); })(t0);
    } else if (animar && !reduced()) { const el = $('#count'); if (el) el.textContent = '0'; }
  }

  async function refrescarCliente(silencioso) {
    try {
      await sincronizar(true);
      const nuevo = await B.miTarjeta();
      S.cardLoadedAt = Date.now();
      if (JSON.stringify(nuevo) !== JSON.stringify(S.card)) { S.card = nuevo; renderCliente(false); if (!silencioso) toast('Tarjeta actualizada', 'success'); }
      else if (!silencioso) toast('Todo al día');
    } catch (e) { if (!silencioso) falla(e); else if (e.auth) falla(e); }
  }

  function sheetCambiarClave() {
    openSheet(`<div class="grab"></div>
      <div class="sheet-head"><div><h2>Cambiar contraseña</h2><small>Elegí una que puedas recordar</small></div><button class="icon-btn" data-action="cerrar" aria-label="Cerrar">${ico('x')}</button></div>
      <form data-form="clave" novalidate>
        <div class="field"><label class="lbl" for="np1">Nueva contraseña</label><input id="np1" type="password" autocomplete="new-password" minlength="6" required></div>
        <div class="field"><label class="lbl" for="np2">Repetir contraseña</label><input id="np2" type="password" autocomplete="new-password" minlength="6" required></div>
        <div class="form-error" id="f-error" role="alert"></div>
        <div class="sheet-actions"><button class="btn btn-purple btn-block" type="submit">Guardar contraseña</button></div>
      </form>`);
    focusFirst('#np1');
  }
  async function guardarClave(form) {
    const a = $('#np1').value, b = $('#np2').value, err = $('#f-error');
    if (a.length < 6) { err.textContent = 'Debe tener al menos 6 caracteres'; return; }
    if (a !== b) { err.textContent = 'Las contraseñas no coinciden'; return; }
    try { await busy($('button[type=submit]', form), () => B.cambiarPassword(a)); closeSheet(); toast('Contraseña actualizada', 'success'); }
    catch (e) { err.textContent = e.message; }
  }

  /* ───────────── VISTA ADMIN ───────────── */
  async function cargarClientes() { S.clientes = await B.admin.listar(); }

  function segs(n) { let h = ''; for (let i = 0; i < PAGOS; i++) h += `<i class="${i < n ? 'on' : ''}"></i>`; return `<div class="segs" aria-hidden="true">${h}</div>`; }
  const estadoBadge = (c) => c.estado === 'completa' ? '<span class="badge badge-green">Premio disponible</span>'
    : c.sellos === 0 ? '<span class="badge badge-gray">Tarjeta nueva</span>' : '<span class="badge badge-purple">En curso</span>';

  function renderAdmin() {
    app().innerHTML = `${ribbon()}<div class="admin">
      ${topbar('<span class="chip-admin">Admin</span>', `<button class="icon-btn" data-action="refrescar-admin" aria-label="Actualizar" title="Actualizar">${ico('refresh')}</button>
        <button class="icon-btn" data-action="salir" aria-label="Cerrar sesión" title="Cerrar sesión">${ico('logout')}</button>`)}
      <div class="admin-body">
        <section class="stats" id="stats"></section>
        <div class="toolbar">
          <label class="search" aria-label="Buscar cliente">${ico('search')}<input id="q" type="search" placeholder="Buscar por nombre o usuario" autocomplete="off" value="${esc(S.q)}"></label>
          <button class="btn btn-purple" data-action="nuevo">${ico('userplus')}<span>Nuevo cliente</span></button>
          ${puente() ? `<button class="btn btn-ghost" data-action="importar-tonsor">${ico('download')}<span>Importar de TONSOR</span></button>` : ''}
        </div>
        <nav class="tabs" id="tabs" role="tablist"></nav>
        <section class="lista" id="lista"></section>
      </div></div>`;
    renderStats(); renderTabs(); renderLista();
    S.fresh = false;
  }

  function renderStats() {
    const el = $('#stats'); if (!el) return;
    const cl = S.clientes;
    const premios = cl.filter((c) => c.estado === 'completa').length;
    el.className = 'stats' + (S.fresh ? ' fresh' : '');
    el.innerHTML = `
      <div class="stat"><div class="v">${cl.length}</div><div class="l">Clientes</div></div>
      <div class="stat${premios ? ' hot' : ''}"><div class="v">${premios}</div><div class="l">Premios por entregar</div></div>
      <div class="stat"><div class="v">${cl.reduce((a, c) => a + Number(c.total_cortes || 0), 0)}</div><div class="l">Cortes totales</div></div>
      <div class="stat"><div class="v">${cl.reduce((a, c) => a + Number(c.premios_canjeados || 0), 0)}</div><div class="l">Premios usados</div></div>`;
  }
  function renderTabs() {
    const el = $('#tabs'); if (!el) return;
    const n = S.clientes.filter((c) => c.estado === 'completa').length;
    el.innerHTML = `<button class="tab${S.tab === 'todos' ? ' active' : ''}" role="tab" aria-selected="${S.tab === 'todos'}" data-action="tab" data-tab="todos">Todos <span class="n">${S.clientes.length}</span></button>
      <button class="tab${n ? ' alert' : ''}${S.tab === 'completaron' ? ' active' : ''}" role="tab" aria-selected="${S.tab === 'completaron'}" data-action="tab" data-tab="completaron">Completaron <span class="n">${n}</span></button>`;
  }
  function filtrados() {
    const q = norm(S.q.trim());
    return S.clientes.filter((c) => (S.tab !== 'completaron' || c.estado === 'completa') && (!q || norm(c.nombre).includes(q) || norm(c.usuario).includes(q)));
  }
  function renderLista() {
    const el = $('#lista'); if (!el) return;
    const l = filtrados();
    el.className = 'lista' + (S.fresh ? ' fresh' : '');
    if (!l.length) {
      el.innerHTML = `<div class="empty" style="grid-column:1/-1">${
        S.clientes.length === 0 ? 'Todavía no hay clientes. Creá el primero con “Nuevo cliente”.'
          : S.q ? `No hay resultados para “${esc(S.q)}”.` : 'Nadie completó la tarjeta todavía.'}</div>`;
      return;
    }
    el.innerHTML = l.map((c, i) => {
      const completa = c.estado === 'completa';
      const accion = !c.activo ? '<span class="badge badge-red">Desactivado</span>'
        : completa ? `<button class="btn btn-green" data-action="canjear" data-id="${esc(c.id)}">${ico('gift')} Premio utilizado</button>`
          : `<button class="btn btn-purple" data-action="sello" data-id="${esc(c.id)}">${ico('plus')} Sumar sello</button>`;
      return `<article class="cli${completa ? ' is-complete' : ''}${c.activo ? '' : ' off'}" style="animation-delay:${Math.min(i, 10) * 0.03}s">
        <button class="cli-main" data-action="detalle" data-id="${esc(c.id)}" aria-label="Ver detalle de ${esc(c.nombre)}">
          <span class="avatar">${esc(inicial(c.nombre))}</span>
          <span class="cli-info"><b>${esc(c.nombre)}${c.vinculado ? '<span class="tag-t" title="Vinculado a TONSOR OS">TONSOR</span>' : ''}</b><small>@${esc(c.usuario)} · ${c.ultimo_corte ? 'último corte ' + hace(c.ultimo_corte) : 'sin cortes aún'}</small></span>
          <span class="cli-count">${c.sellos}<small>/${PAGOS}</small></span>
        </button>
        ${segs(c.sellos)}
        <div class="cli-actions">${accion}<button class="btn btn-ghost" data-action="detalle" data-id="${esc(c.id)}">Detalle</button></div>
      </article>`;
    }).join('');
  }
  function rerenderAdmin() { renderStats(); renderTabs(); renderLista(); }

  async function refrescarAdmin(msg) {
    try {
      const s = await sincronizar(false);
      await cargarClientes(); rerenderAdmin();
      if (S.detalleId) await abrirDetalle(S.detalleId);
      if (msg) toast(msg, 'success');
      avisoSync(s);
    } catch (e) { falla(e); }
  }

  const cliente = (id) => S.clientes.find((c) => c.id === id);

  /* acciones rápidas sobre sellos */
  async function accionSello(id, nota, desdeSheet) {
    const c = cliente(id); if (!c) return;
    try {
      const r = await B.admin.sello(id, nota);
      await cargarClientes(); rerenderAdmin();
      if (desdeSheet) await abrirDetalle(id);
      if (r.estado === 'completa') toast(`¡${c.nombre} completó los ${PAGOS} cortes! Premio disponible`, 'success');
      else toast(`+1 sello para ${c.nombre} (${r.sellos}/${PAGOS})`, 'success', { undo: () => deshacer(id) });
    } catch (e) { falla(e); }
  }
  async function deshacer(id) {
    try { await B.admin.quitarSello(id, 'Deshacer sello'); await cargarClientes(); rerenderAdmin(); if (S.detalleId === id) await abrirDetalle(id); toast('Sello deshecho'); } catch (e) { falla(e); }
  }
  async function accionQuitar(id, nota) {
    const c = cliente(id); if (!c) return;
    if (c.sellos <= 0) { toast('Esta tarjeta no tiene sellos para quitar', 'error'); return; }
    if (!(await confirmar({ titulo: 'Quitar un sello', texto: `Se le quitará el último sello a ${c.nombre} (quedará en ${c.sellos - 1}/${PAGOS}). Usalo solo para corregir errores.`, ok: 'Quitar sello', peligro: true }))) return;
    try { await B.admin.quitarSello(id, nota); await cargarClientes(); rerenderAdmin(); await abrirDetalle(id); toast('Sello quitado'); } catch (e) { falla(e); }
  }
  async function accionCanjear(id, nota, desdeSheet) {
    const c = cliente(id); if (!c) return;
    if (!(await confirmar({ titulo: 'Corte gratis utilizado', texto: `¿Confirmás que ${c.nombre} usó su corte gratis? Se cierra la tarjeta y empieza una nueva en 0/${PAGOS}.`, ok: 'Sí, marcar usado' }))) return;
    try {
      await B.admin.canjear(id, nota); await cargarClientes(); rerenderAdmin();
      if (desdeSheet) await abrirDetalle(id);
      toast(`Premio de ${c.nombre} marcado como utilizado`, 'success');
    } catch (e) { falla(e); }
  }

  /* detalle del cliente */
  const vinculoHint = (c) => !puente() ? ''
    : c.vinculado ? '<p class="hint">Vinculado a TONSOR OS: los cortes se suman solos al cargarlos allá. Usá “Sumar sello” solo si no lo cargaste en TONSOR.</p>'
      : '<p class="hint">Sin vincular: el teléfono de este cliente no coincide con ningún cliente de TONSOR OS.</p>';
  function detalleHTML(c, hist) {
    const completa = c.estado === 'completa';
    return `<div class="grab"></div>
      <div class="sheet-head"><div><h2>${esc(c.nombre)}</h2><small>@${esc(c.usuario)}${c.telefono ? ' · ' + esc(c.telefono) : ''}</small></div>
        <button class="icon-btn" data-action="cerrar" aria-label="Cerrar">${ico('x')}</button></div>
      <div class="d-prog"><div class="big">${c.sellos}<small>/${PAGOS}</small></div>${segs(c.sellos)}</div>
      <div style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap">${estadoBadge(c)}${c.activo ? '' : '<span class="badge badge-red">Cuenta desactivada</span>'}</div>
      ${vinculoHint(c)}
      <div class="d-grid"><div><b>${c.total_cortes}</b><span>Cortes</span></div><div><b>${c.premios_canjeados}</b><span>Premios</span></div><div><b>${c.ultimo_corte ? fmtCorta(c.ultimo_corte) : '—'}</b><span>Último</span></div></div>
      <div class="field nota"><label class="lbl" for="nota-mov">Nota <small>(opcional, no la ve el cliente)</small></label><input id="nota-mov" type="text" maxlength="120" placeholder="Ej: corte + barba" autocomplete="off"></div>
      <div class="d-act">
        ${completa ? `<button class="btn btn-green full" data-action="d-canjear" data-id="${esc(c.id)}">${ico('gift')} Marcar premio como utilizado</button>`
          : `<button class="btn btn-purple" data-action="d-sello" data-id="${esc(c.id)}" ${c.activo ? '' : 'disabled'}>${ico('plus')} Sumar sello</button>`}
        <button class="btn btn-danger${completa ? ' full' : ''}" data-action="d-quitar" data-id="${esc(c.id)}">${ico('minus')} Quitar sello</button>
      </div>
      <div class="sec-lbl">Cuenta</div>
      <div class="sheet-actions two" style="margin-top:0">
        <button class="btn btn-ghost" data-action="editar" data-id="${esc(c.id)}">${ico('edit')} Editar</button>
        <button class="btn btn-ghost" data-action="reset-clave" data-id="${esc(c.id)}">${ico('key')} Contraseña</button>
        <button class="btn btn-danger" style="grid-column:1/-1" data-action="eliminar" data-id="${esc(c.id)}">${ico('trash')} Eliminar cliente</button>
      </div>
      <div class="sec-lbl">Historial de movimientos</div>
      ${hist === null ? '<div class="empty"><span class="spinner sm"></span></div>'
        : hist.length ? `<ul class="hist admin-h">${hist.map((m) => histItem(m, true)).join('')}</ul>` : '<div class="empty">Sin movimientos todavía.</div>'}`;
  }
  async function abrirDetalle(id) {
    const c = cliente(id); if (!c) { closeSheet(); return; }
    const nota = sheetEl ? ($('#nota-mov', sheetEl) || {}).value : '';
    S.detalleId = id;
    openSheet(detalleHTML(c, null));
    if (nota) $('#nota-mov', sheetEl).value = nota;
    try {
      const h = await B.admin.historial(id);
      if (S.detalleId !== id || !sheetEl) return;
      const val = ($('#nota-mov', sheetEl) || {}).value;
      const sc = sheetEl.scrollTop;
      sheetEl.innerHTML = detalleHTML(cliente(id) || c, h);
      if (val) $('#nota-mov', sheetEl).value = val;
      sheetEl.scrollTop = sc;
    } catch (e) { falla(e); }
  }
  const notaVal = () => (($('#nota-mov', sheetEl) || {}).value || '').trim();

  /* formulario crear / editar */
  function sheetCliente(c) {
    const nuevo = !c;
    openSheet(`<div class="grab"></div>
      <div class="sheet-head"><div><h2>${nuevo ? 'Nuevo cliente' : 'Editar cliente'}</h2><small>${nuevo ? 'Se crea su cuenta y su tarjeta de fidelidad' : '@' + esc(c.usuario)}</small></div>
        <button class="icon-btn" data-action="cerrar" aria-label="Cerrar">${ico('x')}</button></div>
      <form data-form="cliente" novalidate>
        <input type="hidden" name="id" value="${nuevo ? '' : esc(c.id)}">
        <div class="field"><label class="lbl" for="f-nombre">Nombre completo</label><input id="f-nombre" name="nombre" type="text" maxlength="80" autocomplete="off" required value="${nuevo ? '' : esc(c.nombre)}" placeholder="Juan Pérez"></div>
        <div class="field"><label class="lbl" for="f-usuario">Usuario</label><input id="f-usuario" name="usuario" type="text" maxlength="30" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" required value="${nuevo ? '' : esc(c.usuario)}" placeholder="juanperez">
          <div class="hint">3-30 caracteres: letras, números, punto, guion.</div></div>
        ${nuevo ? `<div class="field"><label class="lbl" for="f-pass">Contraseña</label><div class="input-row"><input id="f-pass" name="password" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" required minlength="6" value="${genPass(8)}">
          <button type="button" class="icon-btn" style="width:46px;height:46px" data-action="gen-clave" aria-label="Generar otra contraseña" title="Generar otra">${ico('dice')}</button></div></div>` : ''}
        <div class="field"><label class="lbl" for="f-tel">Teléfono / WhatsApp <small>(opcional)</small></label><input id="f-tel" name="telefono" type="tel" inputmode="tel" maxlength="30" autocomplete="off" value="${nuevo ? '' : esc(c.telefono || '')}" placeholder="11 5555 0101"></div>
        ${nuevo ? '' : `<label class="switch"><div><b>Cuenta activa</b><small>Si la desactivás, no podrá ingresar</small></div><input type="checkbox" name="activo" ${c.activo ? 'checked' : ''}><span class="track"></span></label>`}
        <div class="form-error" id="f-error" role="alert" style="margin-top:14px"></div>
        <div class="sheet-actions"><button class="btn btn-purple btn-block" type="submit">${nuevo ? 'Crear cliente' : 'Guardar cambios'}</button></div>
      </form>`);
    if (nuevo) {
      const nom = $('#f-nombre'), usr = $('#f-usuario');
      let tocado = false;
      usr.addEventListener('input', () => { tocado = true; });
      nom.addEventListener('input', () => { if (!tocado) usr.value = nom.value.trim() ? sugerirUsuario(nom.value) : ''; });
    }
    focusFirst('#f-nombre');
  }

  async function guardarCliente(form) {
    const err = $('#f-error'); err.textContent = '';
    const id = form.id.value;
    const datos = { nombre: form.nombre.value.trim(), usuario: form.usuario.value.trim().toLowerCase(), telefono: form.telefono.value.trim() };
    if (!datos.nombre) { err.textContent = 'Falta el nombre'; return; }
    if (!/^[a-z0-9._-]{3,30}$/.test(datos.usuario)) { err.textContent = 'Usuario inválido: 3-30 caracteres con letras, números, punto o guion.'; return; }
    const btn = $('button[type=submit]', form);
    try {
      if (!id) {
        datos.password = form.password.value;
        if (datos.password.length < 6) { err.textContent = 'La contraseña debe tener al menos 6 caracteres'; return; }
        await busy(btn, () => B.admin.crear(datos));
        if (datos.telefono) await sincronizar(true);
        await cargarClientes(); rerenderAdmin();
        sheetCredenciales(datos.nombre, datos.usuario, datos.password, datos.telefono, true);
      } else {
        datos.activo = form.activo.checked;
        await busy(btn, () => B.admin.editar(id, datos));
        if (datos.telefono) await sincronizar(true);
        await cargarClientes(); rerenderAdmin();
        toast('Cliente actualizado', 'success');
        await abrirDetalle(id);
      }
    } catch (e) { if (e.auth) falla(e); else err.textContent = e.message; }
  }

  function sheetClave(c) {
    openSheet(`<div class="grab"></div>
      <div class="sheet-head"><div><h2>Nueva contraseña</h2><small>${esc(c.nombre)} · @${esc(c.usuario)}</small></div><button class="icon-btn" data-action="cerrar" aria-label="Cerrar">${ico('x')}</button></div>
      <form data-form="reset" novalidate><input type="hidden" name="id" value="${esc(c.id)}">
        <div class="field"><label class="lbl" for="r-pass">Contraseña</label><div class="input-row"><input id="r-pass" name="password" type="text" autocomplete="off" autocapitalize="none" spellcheck="false" minlength="6" required value="${genPass(8)}">
          <button type="button" class="icon-btn" style="width:46px;height:46px" data-action="gen-clave" data-target="r-pass" aria-label="Generar otra">${ico('dice')}</button></div>
          <div class="hint">Por seguridad no se puede ver la contraseña anterior; se reemplaza por esta.</div></div>
        <div class="form-error" id="f-error" role="alert"></div>
        <div class="sheet-actions"><button class="btn btn-purple btn-block" type="submit">Guardar contraseña</button></div>
      </form>`);
  }
  async function guardarReset(form) {
    const c = cliente(form.id.value), p = form.password.value, err = $('#f-error');
    if (p.length < 6) { err.textContent = 'La contraseña debe tener al menos 6 caracteres'; return; }
    try { await busy($('button[type=submit]', form), () => B.admin.editar(c.id, { password: p })); sheetCredenciales(c.nombre, c.usuario, p, c.telefono, false); }
    catch (e) { if (e.auth) falla(e); else err.textContent = e.message; }
  }

  function mensajeCredenciales(nombre, usuario, clave) {
    const url = location.origin;
    return `¡Hola ${nombre.split(' ')[0]}! 💈 Ya tenés tu tarjeta de fidelidad de Siringo Barber: cada corte suma un sello y después de 5 cortes el 6° es GRATIS.\n\nIngresá en ${url}\nUsuario: ${usuario}\nContraseña: ${clave}`;
  }
  function sheetCredenciales(nombre, usuario, clave, tel, esNuevo) {
    const wa = waLink(tel, mensajeCredenciales(nombre, usuario, clave));
    openSheet(`<div class="grab"></div>
      <div class="center"><div class="ok-ico">${ico('check')}</div>
      <div class="sheet-head" style="justify-content:center"><div><h2>${esNuevo ? 'Cliente creado' : 'Contraseña actualizada'}</h2><small>Pasale estos datos a ${esc(nombre)}</small></div></div></div>
      <div class="cred"><div><span>Usuario</span><code>${esc(usuario)}</code></div><div><span>Contraseña</span><code>${esc(clave)}</code></div></div>
      <p class="hint center" style="margin-top:10px">Anotala ahora: después no se puede volver a ver.</p>
      <div class="sheet-actions">
        <button class="btn btn-purple btn-block" data-action="copiar-cred" data-n="${esc(nombre)}" data-u="${esc(usuario)}" data-p="${esc(clave)}">${ico('copy')} Copiar datos</button>
        ${wa ? `<a class="btn btn-green btn-block" href="${esc(wa)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none">${ico('chat')} Enviar por WhatsApp</a>` : ''}
        <button class="btn btn-ghost btn-block" data-action="cerrar">Listo</button>
      </div>`);
  }

  async function eliminarCliente(id) {
    const c = cliente(id); if (!c) return;
    if (!(await confirmar({ titulo: 'Eliminar cliente', texto: `Se borrará la cuenta de ${c.nombre}, su tarjeta y todo su historial. No se puede deshacer. Si solo querés que no ingrese, mejor desactivá la cuenta.`, ok: 'Eliminar', peligro: true }))) return;
    try { await B.admin.eliminar(id); closeSheet(); await cargarClientes(); rerenderAdmin(); toast(`${c.nombre} eliminado`); } catch (e) { falla(e); }
  }

  /* ───────────── importar clientes de TONSOR OS ───────────── */
  const impHead = (sub) => `<div class="grab"></div><div class="sheet-head"><div><h2>Importar de TONSOR</h2><small>${sub}</small></div>
    <button class="icon-btn" data-action="cerrar" aria-label="Cerrar">${ico('x')}</button></div>`;

  async function sheetImportar() {
    openSheet(impHead('Clientes de tu barbería que todavía no tienen cuenta') + '<div class="empty"><span class="spinner sm"></span></div>');
    try {
      const r = await B.admin.importables();
      if (!sheetEl) return;
      sheetEl.innerHTML = importarHTML(r);
      actualizarImp();
    } catch (e) { if (e.auth) falla(e); else { closeSheet(); toast(e.message, 'error'); } }
  }
  function importarHTML(r) {
    const sinTel = r.sinTelefono ? `<p class="hint">${plural(r.sinTelefono, 'cliente de TONSOR no tiene', 'clientes de TONSOR no tienen')} teléfono y no se puede${r.sinTelefono === 1 ? '' : 'n'} importar.</p>` : '';
    if (!r.clientes.length) {
      return impHead('Clientes de tu barbería que todavía no tienen cuenta') +
        `<div class="empty">${r.vinculados ? 'Todos tus clientes de TONSOR OS ya tienen cuenta. 🎉' : 'No hay clientes para importar.'}</div>${sinTel}
         <div class="sheet-actions"><button class="btn btn-ghost btn-block" data-action="cerrar">Cerrar</button></div>`;
    }
    return impHead(`${plural(r.clientes.length, 'cliente sin cuenta', 'clientes sin cuenta')}`) + `<form data-form="importar" novalidate>
      <label class="chk all"><input type="checkbox" data-action="imp-todos" checked><span><b>Seleccionar todos</b></span></label>
      <div class="imp-list">${r.clientes.map((c) => `<label class="chk"><input type="checkbox" name="ids" value="${esc(c.id)}" checked>
        <span><b>${esc(c.nombre)}</b><small>${esc(c.telefono)}${c.repetido ? ' · teléfono repetido en TONSOR' : ''}</small></span></label>`).join('')}</div>
      ${sinTel}
      <p class="hint">Se crea una cuenta por cliente con usuario y contraseña generados. Después podés mandarle los datos por WhatsApp. Los cortes cargados en TONSOR desde hoy empiezan a sumar sellos solos.</p>
      <div class="form-error" id="f-error" role="alert"></div>
      <div class="sheet-actions"><button class="btn btn-purple btn-block" type="submit" id="imp-btn">Crear cuentas</button></div></form>`;
  }
  function actualizarImp() {
    if (!sheetEl) return;
    const cajas = [...sheetEl.querySelectorAll('input[name=ids]')];
    if (!cajas.length) return;
    const n = cajas.filter((c) => c.checked).length;
    const todos = sheetEl.querySelector('[data-action=imp-todos]');
    if (todos) { todos.checked = n === cajas.length; todos.indeterminate = n > 0 && n < cajas.length; }
    const b = $('#imp-btn', sheetEl);
    if (b && !b.dataset.busy) { b.disabled = n === 0; b.textContent = n ? `Crear ${plural(n, 'cuenta', 'cuentas')}` : 'Elegí al menos uno'; }
  }
  async function importarClientes(form) {
    const ids = [...form.querySelectorAll('input[name=ids]:checked')].map((i) => i.value);
    if (!ids.length) return;
    const btn = $('#imp-btn'), err = $('#f-error');
    err.textContent = ''; btn.disabled = true; btn.dataset.busy = '1';
    const creados = [], errores = [];
    try {
      for (let i = 0; i < ids.length; i += 20) {
        btn.textContent = `Creando cuentas… ${i}/${ids.length}`;
        const r = await B.admin.importar(ids.slice(i, i + 20));
        creados.push(...r.creados); errores.push(...r.errores);
      }
    } catch (e) {
      if (e.auth) { falla(e); return; }
      errores.push({ nombre: 'Importación interrumpida', error: e.message });
    }
    if (!creados.length) {
      delete btn.dataset.busy; actualizarImp();
      err.textContent = errores.length ? errores.map((x) => `${x.nombre}: ${x.error}`).join(' · ') : 'No se creó ninguna cuenta';
      return;
    }
    await sincronizar(true);
    try { await cargarClientes(); rerenderAdmin(); } catch (e) { /* se actualiza luego */ }
    sheetImportados(creados, errores);
  }
  function sheetImportados(creados, errores) {
    S.credsTxt = creados.map((c) => `${c.nombre}\nUsuario: ${c.usuario}\nContraseña: ${c.password}`).join('\n\n');
    openSheet(`<div class="grab"></div>
      <div class="center"><div class="ok-ico">${ico('check')}</div>
      <div class="sheet-head" style="justify-content:center"><div><h2>${plural(creados.length, 'cuenta creada', 'cuentas creadas')}</h2><small>Copiá o enviá los datos ahora: las contraseñas no se pueden volver a ver</small></div></div></div>
      <div class="sheet-actions" style="margin-top:0"><button class="btn btn-purple btn-block" data-action="copiar-todos">${ico('copy')} Copiar datos de todos</button></div>
      <div class="imp-list res">${creados.map((c) => {
        const wa = waLink(c.telefono, mensajeCredenciales(c.nombre, c.usuario, c.password));
        return `<div class="imp-row"><div><b>${esc(c.nombre)}</b><code>${esc(c.usuario)} · ${esc(c.password)}</code></div>
          ${wa ? `<a class="icon-btn" href="${esc(wa)}" target="_blank" rel="noopener noreferrer" aria-label="Enviar por WhatsApp a ${esc(c.nombre)}" title="Enviar por WhatsApp">${ico('chat')}</a>` : ''}</div>`;
      }).join('')}</div>
      ${errores.length ? `<div class="form-error" style="margin-top:12px">No se pudo: ${errores.map((x) => esc(`${x.nombre} (${x.error})`)).join(', ')}</div>` : ''}
      <div class="sheet-actions"><button class="btn btn-ghost btn-block" data-action="cerrar">Listo</button></div>`);
  }

  /* ───────────── eventos ───────────── */
  const ACTIONS = {
    cerrar: () => closeSheet(),
    salir: () => logout(),
    'ver-clave': (el) => { const i = el.previousElementSibling; const ver = i.type === 'password'; i.type = ver ? 'text' : 'password'; el.innerHTML = ico(ver ? 'eyeoff' : 'eye'); el.setAttribute('aria-label', ver ? 'Ocultar contraseña' : 'Mostrar contraseña'); },
    'demo-fill': (el) => { $('#usuario').value = el.dataset.u; $('#clave').value = el.dataset.p; $('#clave').focus(); },
    'demo-reset': (el, e) => { e.preventDefault(); B.reiniciarDemo(); location.reload(); },
    refrescar: () => refrescarCliente(false),
    'cambiar-clave': () => sheetCambiarClave(),
    'refrescar-admin': () => refrescarAdmin('Datos actualizados'),
    tab: (el) => { S.tab = el.dataset.tab; renderTabs(); renderLista(); },
    nuevo: () => sheetCliente(null),
    detalle: (el) => abrirDetalle(el.dataset.id),
    sello: (el) => busy(el, () => accionSello(el.dataset.id, '', false)),
    canjear: (el) => accionCanjear(el.dataset.id, '', false),
    'd-sello': (el) => busy(el, () => accionSello(el.dataset.id, notaVal(), true)),
    'd-quitar': (el) => accionQuitar(el.dataset.id, notaVal()),
    'd-canjear': (el) => accionCanjear(el.dataset.id, notaVal(), true),
    editar: (el) => sheetCliente(cliente(el.dataset.id)),
    'reset-clave': (el) => sheetClave(cliente(el.dataset.id)),
    eliminar: (el) => eliminarCliente(el.dataset.id),
    'importar-tonsor': () => sheetImportar(),
    'imp-todos': (el) => { sheetEl.querySelectorAll('input[name=ids]').forEach((c) => { c.checked = el.checked; }); actualizarImp(); },
    'copiar-todos': async () => toast((await copiar(S.credsTxt)) ? 'Datos copiados' : 'No se pudo copiar', 'success'),
    'gen-clave': (el) => { const i = $('#' + (el.dataset.target || 'f-pass')); if (i) i.value = genPass(8); },
    'copiar-cred': async (el) => {
      const txt = mensajeCredenciales(el.dataset.n, el.dataset.u, el.dataset.p);
      toast((await copiar(txt)) ? 'Datos copiados' : 'No se pudo copiar', 'success');
    },
  };
  const FORMS = { login, cliente: guardarCliente, reset: guardarReset, clave: guardarClave, importar: importarClientes };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || el.tagName === 'A' && el.dataset.action === undefined) return;
    const fn = ACTIONS[el.dataset.action];
    if (!fn) return;
    // el overlay solo cierra si se hace clic en el fondo mismo
    if (el.classList.contains('overlay') && e.target !== el) return;
    fn(el, e);
  });
  document.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    const fn = FORMS[f.dataset.form];
    if (fn) fn(f);
  });
  document.addEventListener('change', (e) => { if (e.target.name === 'ids') actualizarImp(); });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'q') { S.q = e.target.value; renderLista(); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheetEl) closeSheet(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.user && S.user.rol !== 'admin' && Date.now() - S.cardLoadedAt > 15000) refrescarCliente(true);
  });

  /* ───────────── arranque ───────────── */
  async function boot() {
    try {
      B = USA_SUPABASE ? await window.SiringoSupabaseBackend(CFG) : window.SiringoDemoBackend(CFG);
    } catch (e) {
      app().innerHTML = `<div class="splash"><div class="empty">${esc(e.message)}</div></div>`;
      return;
    }
    try {
      const u = await B.init();
      if (u) { S.user = u; await entrar(); } else renderLogin();
    } catch (e) { renderLogin(); }
  }
  boot();
})();
