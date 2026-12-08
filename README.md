# Siringo Barber Clientes

App de fidelización por QR: tarjeta de 9 cortes + regalo, el siguiente corte es gratis.
HTML + CSS + JS puro, base de datos y login en **Supabase**, alojada en **Vercel**.
Tiene su propio Supabase (logins y tarjetas), y se **vincula con TONSOR OS en modo solo lectura**: toma tus clientes y los cortes cargados allá para sumar los sellos solos. TONSOR OS no se modifica (solo se agrega 1 tabla y 1 función nuevas) y los clientes nunca tocan su base.

## Probarla ya (modo demo)

Con `js/config.js` vacío la app corre con datos de prueba guardados en tu navegador.

```bash
cd siringo-barber-clientes
python3 -m http.server 8765      # luego abrí http://localhost:8765
```

Usuarios demo: `admin / admin1234`, `juan / juan1234`, `maria / maria1234` (premio disponible).

## Puesta en producción

### 1. Supabase (base de datos + login)
1. Creá un proyecto nuevo en supabase.com (**no** uses el de TONSOR OS).
2. **SQL Editor → New query**: pegá todo `supabase/schema.sql` y ejecutá.
3. **Authentication → Providers → Email**: desactivá **"Allow new users to sign up"** (así nadie puede registrarse solo). Dejá "Confirm email" como esté.
4. **Authentication → Users → Add user → Create new user**: email `admin@clientes.siringo.app` (o `tunombre@clientes.siringo.app`), una contraseña fuerte y tildá **Auto Confirm User**.
5. En el SQL Editor ejecutá (cambiá `admin` si elegiste otro usuario):
   ```sql
   update public.perfiles set rol = 'admin' where usuario = 'admin';
   delete from public.tarjetas where cliente_id = (select id from public.perfiles where usuario = 'admin');
   ```
6. **Project Settings → API**: copiá la *Project URL*, la *anon public key* y la *service_role key*.

### 2. Configurar la app
En `js/config.js` pegá `SUPABASE_URL` y `SUPABASE_ANON_KEY` (la anon key es pública por diseño).

### 3. Vercel
1. Subí la carpeta a un repositorio de GitHub e importalo en vercel.com (sin framework, sin build).
2. **Settings → Environment Variables**:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` ← secreta, solo vive en Vercel
3. Deploy. Ingresá con tu usuario admin (`admin`) para crear clientes.

### 4. El QR
Generá un QR que apunte a la URL de Vercel (o a tu dominio propio) con cualquier generador gratuito, e imprimilo. Los clientes pueden usar "Agregar a pantalla de inicio" para tenerla como app.

## Vincular con TONSOR OS (sellos automáticos)

Cada vez que cargás una visita **"corte"** o **"corte + barba"** en TONSOR OS, el cliente recibe su sello solo. Se vincula por **teléfono** (se comparan los últimos 8 dígitos, así que `11 5555-0101`, `+54 9 11 5555 0101` y `011 15 5555 0101` coinciden).

**Cuándo se actualiza:** cuando el cliente abre o actualiza su tarjeta, y cuando abrís o actualizás el panel admin.

**Reglas**
- Solo cuentan las visitas desde el día en que se activa el puente (`SYNC_DESDE`, por defecto el día de la primera sincronización): no se regalan sellos por cortes viejos.
- Si la tarjeta está completa y se carga un corte con **precio 0**, se toma como el corte gratis: se marca el premio como utilizado y arranca una tarjeta nueva.
- Si la tarjeta está completa y se carga un corte **pago**, queda esperando: el panel te avisa y se cuenta cuando marques el premio como utilizado.
- Si borrás o corregís una visita en TONSOR, el sello se anula solo. Lo que corrijas a mano en este panel no se revierte.

**Puesta en marcha** (una sola vez)
1. **En el Supabase de TONSOR OS** → SQL Editor: seguí los pasos del archivo `tonsor/siringo_bridge.sql` (genera un token, crea 1 tabla y 1 función nuevas; no toca nada existente). La consulta D te muestra cómo están escritos tus servicios para confirmar que coinciden con `corte` y `corte + barba`.
2. **En el Supabase de la app de clientes** → SQL Editor: ejecutá `supabase/migracion-tonsor.sql` (después de `schema.sql`).
3. **En Vercel** → Environment Variables, agregá:
   - `TONSOR_SUPABASE_URL` y `TONSOR_SUPABASE_ANON_KEY` (Project Settings → API del Supabase de TONSOR OS)
   - `TONSOR_BRIDGE_TOKEN` (el token del paso 1)
   - opcionales: `SERVICIOS_CORTE` (por defecto `corte,corte + barba`), `SYNC_DESDE` (`AAAA-MM-DD`)
4. En `js/config.js` poné `TONSOR_PUENTE: true` y volvé a desplegar.
5. En el panel admin: **Importar de TONSOR** → elegís los clientes → se crean sus cuentas con usuario y contraseña, listos para mandar por WhatsApp. Los clientes que ya tenías con el mismo teléfono se vinculan solos.

La anon key de TONSOR solo puede llamar a `siringo_bridge`, que exige el token y devuelve únicamente datos de SIRINGO BARBER (nunca de otras empresas). No se usa la service_role de TONSOR.

## Cómo se usa

- **Alta de cliente**: *Nuevo cliente* → nombre (el usuario se sugiere solo) → contraseña generada → *Enviar por WhatsApp* o copiar los datos.
- **Cada corte**: buscá al cliente y tocá *Sumar sello* (tiene *Deshacer* por 6 segundos). Al llegar a 10 aparece como *Premio disponible*.
- **Corte gratis**: *Premio utilizado* cierra la tarjeta y arranca una nueva en 0/10.
- **Errores**: *Detalle → Quitar sello*. El sello queda tachado en el historial.
- **Pestaña "Completaron"**: quiénes tienen el premio listo.
- Desactivar una cuenta bloquea el ingreso sin borrar el historial; eliminar borra todo.

## Seguridad

- RLS activado en todas las tablas; no hay políticas de escritura, así que el navegador no puede modificar sellos, roles ni datos.
- El cliente lee solo lo suyo mediante `mi_tarjeta()` (no ve notas internas ni a otros clientes).
- Sellos y premios solo cambian con funciones `admin_*` que validan en el servidor que quien llama es admin.
- Crear/editar/eliminar usuarios pasa por `api/clientes.js`, que verifica el token y el rol admin; la `service_role` nunca llega al navegador.
- Encabezados de seguridad y CSP en `vercel.json`.
- Los usuarios se guardan internamente como `usuario@clientes.siringo.app` (no se envían mails). Si cambiás `EMAIL_DOMAIN` en `config.js`, cambialo igual en Vercel.

## Estructura

```
index.html · css/styles.css · js/{config,app,backend-demo,backend-supabase}.js
api/clientes.js        función serverless (alta/edición/baja de usuarios)
api/sync.js            puente con TONSOR OS (sincronizar, importar clientes)
tonsor/siringo_bridge.sql   script para correr en el Supabase de TONSOR OS
supabase/schema.sql    tablas, RLS, funciones
supabase/migracion-tonsor.sql   campos y lógica del vínculo con TONSOR OS
vercel.json · manifest.webmanifest · íconos
```
