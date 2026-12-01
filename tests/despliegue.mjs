import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import pg from 'pg'

// Simula Render: una base que ya usa otro sistema en el esquema "public" y una API conectada con DATABASE_URL.
const { env } = await import('../src/config/env.js')
if (env.nodeEnv !== 'development' || !env.db.name.endsWith('_test')) throw Error('Solo en la base de pruebas.')
const nombre = env.db.name.replace(/_test$/, '_despliegue_test')
const url = new URL('postgresql://x')
Object.assign(url, { username: env.db.user, password: env.db.password, hostname: env.db.host, port: String(env.db.port), pathname: `/${nombre}` })
const conectar = async (database) => { const c = new pg.Client({ host: env.db.host, port: env.db.port, user: env.db.user, password: env.db.password, database }); await c.connect(); return c }
const filas = async (c, s) => (await c.query(s)).rows
let n = 0
const ok = (c, m) => { assert(c, m); n++ }

const admin = await conectar('postgres')
await admin.query(`DROP DATABASE IF EXISTS "${nombre}" WITH (FORCE)`)
await admin.query(`CREATE DATABASE "${nombre}"`)
const db = await conectar(nombre)
const limpio = { PATH: process.env.PATH, NODE_ENV: 'production', DATABASE_URL: url.href, JWT_SECRET: randomBytes(32).toString('hex'), CORS_ORIGINS: 'https://kmael9499.github.io', PORT: '4391', DB_HOST: '', DB_NAME: '', DB_USER: '', DB_PASSWORD: '', DB_PORT: '', DB_SCHEMA: '', DB_SSL: '' }
const correr = (script, extra = {}) => spawnSync('npm', ['run', '--silent', script], { encoding: 'utf8', env: { ...limpio, ...extra } })
let api
try {
  // Tabla del otro sistema, con el mismo nombre que una nuestra
  await db.query('CREATE TABLE public.usuarios (nombre text); INSERT INTO public.usuarios VALUES (\'del-panel\')')

  const uno = correr('db:desplegar', { TERRITORIOS_ABIERTOS: 'Barranca, Lima Metropolitana' })
  ok(uno.status === 0, `primer despliegue sobre base sin tablas: ${uno.stdout}${uno.stderr}`)
  const publicas = await filas(db, "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'")
  assert.deepEqual(publicas.map((t) => t.table_name), ['usuarios']); n++
  assert.deepEqual(await filas(db, 'SELECT * FROM public.usuarios'), [{ nombre: 'del-panel' }]); n++
  ok((await filas(db, "SELECT 1 FROM pg_proc p JOIN pg_namespace s ON s.oid = p.pronamespace WHERE s.nspname = 'public' AND proname = 'tocar_actualizado_en'")).length === 0, 'sin funciones en public')
  ok((await filas(db, "SELECT 1 FROM information_schema.tables WHERE table_schema = 'partners'")).length === 20, '19 tablas y la de migraciones')
  const abiertos = await filas(db, "SELECT nombre FROM partners.territorios WHERE estado = 'abierta' ORDER BY nombre")
  assert.deepEqual(abiertos.map((t) => t.nombre), ['Barranca', 'Lima Metropolitana']); n++

  // Repetir el despliegue no duplica ni reabre lo que Dirección haya cerrado
  await db.query("UPDATE partners.territorios SET estado = 'cerrada' WHERE nombre = 'Barranca'")
  const dos = correr('db:desplegar', { TERRITORIOS_ABIERTOS: 'Barranca' })
  ok(dos.status === 0, dos.stdout + dos.stderr)
  assert.deepEqual(await filas(db, "SELECT estado, (SELECT COUNT(*)::int FROM partners.territorios) AS total FROM partners.territorios WHERE nombre = 'Barranca'"), [{ estado: 'cerrada', total: 4 }]); n++

  // Protecciones: ni borrar en producción ni usar el esquema del otro sistema
  ok(correr('db:reiniciar').status !== 0, 'no reinicia en producción')
  const publico = correr('db:desplegar', { DB_SCHEMA: 'public' })
  ok(publico.status !== 0 && /public/.test(publico.stderr), 'rechaza el esquema public')

  // La API arranca en modo producción y responde
  api = spawn(process.execPath, ['src/server.js'], { env: limpio, stdio: 'ignore' })
  let r
  for (let i = 0; i < 50 && !r; i++) { await new Promise((s) => setTimeout(s, 200)); r = await fetch('http://127.0.0.1:4391/api/territorios', { headers: { Origin: 'https://kmael9499.github.io' } }).catch(() => null) }
  ok(r?.status === 200 && r.headers.get('access-control-allow-origin') === 'https://kmael9499.github.io', 'API responde con permiso para la web')
  ok((await r.json()).datos.length === 4, 'cuatro territorios')

  // Si la base corta las conexiones, la API sigue viva
  await db.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()')
  await new Promise((s) => setTimeout(s, 500))
  const despues = await fetch('http://127.0.0.1:4391/api/salud')
  ok(despues.status === 200, 'se recupera de un corte')
  console.log(`OK: ${n} comprobaciones de despliegue.`)
} finally {
  api?.kill()
  await db.end().catch(() => {})
  await admin.query(`DROP DATABASE IF EXISTS "${nombre}" WITH (FORCE)`)
  await admin.end()
}
