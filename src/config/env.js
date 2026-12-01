import 'dotenv/config'

// Lee y valida las variables de entorno una sola vez al arrancar.
const fallar = (mensaje) => {
  console.error(`Configuración inválida: ${mensaje}`)
  process.exit(1)
}

// La base se indica con DATABASE_URL (Render) o con las variables DB_* sueltas
const requeridas = process.env.DATABASE_URL ? ['JWT_SECRET'] : ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'JWT_SECRET']
const faltantes = requeridas.filter((n) => !process.env[n])
if (faltantes.length) fallar(`faltan variables en el archivo .env: ${faltantes.join(', ')}. Copia .env.example como .env y complétalo.`)

const nodeEnv = process.env.NODE_ENV || 'development'
const esProduccion = nodeEnv === 'production'

if (esProduccion && process.env.JWT_SECRET.length < 32) {
  fallar('JWT_SECRET debe tener al menos 32 caracteres en producción.')
}

// Orígenes del navegador autorizados. En desarrollo, si no se define, se usan los del portal local.
const ORIGENES_DESARROLLO = ['http://localhost:5173', 'http://127.0.0.1:5173']
let corsOrigins = (process.env.CORS_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean)
if (!corsOrigins.length) {
  if (esProduccion) fallar('CORS_ORIGINS está vacío. Define los dominios del portal, por ejemplo https://partners.tuplus.pe.')
  if (nodeEnv === 'development') corsOrigins = ORIGENES_DESARROLLO
}

// Correo saliente: Brevo (por HTTPS) si hay BREVO_API_KEY; si no, SMTP
const brevo = { apiKey: process.env.BREVO_API_KEY || '', desde: process.env.CORREO_REMITENTE || process.env.SMTP_FROM || '' }
const correoListo = brevo.apiKey ? !!brevo.desde : !!(process.env.SMTP_USER && process.env.SMTP_PASS)
if (esProduccion && !correoListo) {
  console.warn('AVISO: falta configurar el correo (BREVO_API_KEY y CORREO_REMITENTE, o SMTP_USER y SMTP_PASS). No saldrá ningún correo: Dirección no podrá entrar ni se podrán activar Partners.')
}

const esquema = process.env.DB_SCHEMA || 'partners'
if (!/^[a-z_][a-z0-9_]*$/.test(esquema)) fallar('DB_SCHEMA solo admite minúsculas, números y guion bajo.')
if (esquema === 'public') fallar('DB_SCHEMA no puede ser public: ese espacio puede ser de otro sistema.')
const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null

export const env = {
  port: Number(process.env.PORT) || 4000,
  nodeEnv,
  esProduccion,
  corsOrigins,
  // Cantidad de proxys delante de la API (para leer bien la IP real en el límite de intentos)
  trustProxy: Number(process.env.TRUST_PROXY) || 0,
  db: {
    url: process.env.DATABASE_URL || '',
    host: url ? url.hostname : process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 5432,
    name: url ? url.pathname.slice(1) : process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    schema: esquema,
    // Conexión cifrada: necesaria al conectar desde fuera de la red del proveedor (DB_SSL=true)
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
  },
  jwtSecret: process.env.JWT_SECRET,
  sesionMinutos: Number(process.env.SESION_MINUTOS) || 480,
  inactividadMinutos: Number(process.env.INACTIVIDAD_MINUTOS) || 30,
  requiere2faRoles: (process.env.REQUIERE_2FA_ROLES || 'direccion').split(',').map((r) => r.trim()).filter(Boolean),
  // Dirección del portal, para los enlaces que se envían por correo
  portalUrl: (process.env.PORTAL_URL || corsOrigins[0] || '').replace(/\/+$/, ''),
  adminPanelApiKey: process.env.ADMIN_PANEL_API_KEY || '',
  brevo,
  smtp: {
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT) || 465,
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    desde: process.env.SMTP_FROM || process.env.SMTP_USER || '',
  },
}