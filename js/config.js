/**
 * Configuración de Siringo Barber Clientes.
 *
 * Con SUPABASE_URL y SUPABASE_ANON_KEY vacíos la app arranca en MODO DEMO
 * (datos de prueba guardados solo en tu navegador). Para producción completá
 * los dos valores con los de TU proyecto de Supabase
 * (Project Settings → API). La anon key es pública por diseño: la seguridad
 * real la dan las políticas RLS de supabase/schema.sql.
 *
 * NUNCA pegues acá la service_role key.
 */
window.SIRINGO_CONFIG = {
  SUPABASE_URL: 'https://kxpzwfslexyjwmrlbyyf.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt4cHp3ZnNsZXh5andtcmxieXlmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY2OTc4NjQsImV4cCI6MjExMjI3Mzg2NH0.4lwZiPrHjpxlAwe9hrnpZFnNuSCu8f3Ue-7BiNZGAl8',

  // Los usuarios se convierten internamente en un email "usuario@dominio".
  // Debe coincidir con la variable EMAIL_DOMAIN de Vercel (si la cambiás).
  EMAIL_DOMAIN: 'clientes.siringo.app',

  // Vínculo con TONSOR OS: true = los sellos se suman solos desde las visitas
  // "corte" / "corte + barba" cargadas en TONSOR y se pueden importar clientes.
  // Requiere haber hecho la configuración de la sección "Vincular con TONSOR OS"
  // del README (script en TONSOR + variables en Vercel).
  TONSOR_PUENTE: false,

  // Cortes necesarios para el premio (el esquema SQL está fijado en 10).
  SELLOS_META: 10,
};
