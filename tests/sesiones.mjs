import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// Sesiones en el servidor, contraseña temporal obligatoria y recuperación de contraseña.
// La ejecuta tests/correr.mjs contra la base aparte.
process.env.SMTP_USER = ''; process.env.SMTP_PASS = ''; process.env.BREVO_API_KEY = '' // las pruebas nunca envían correos reales
process.env.TRUST_PROXY = '1'
process.env.PORTAL_URL = 'http://localhost:5173'
const { env } = await import('../src/config/env.js')
if (env.nodeEnv !== 'development' || !['localhost', '127.0.0.1'].includes(env.db.host)) throw Error('Las pruebas requieren una base local de desarrollo.')
const { pool } = await import('../src/config/db.js')
const { app } = await import('../src/app.js')
const { hashContrasena } = await import('../src/services/authService.js')

// En desarrollo el correo se imprime en la consola: se captura para leer enlaces y claves
const buzon = []
const escribir = console.log
console.log = (...a) => {
  const texto = a.join(' ')
  if (/^(\n?----|Para:|-----)/.test(texto)) { buzon.push(texto); return }
  escribir(...a)
}
const correoPara = async (correo) => {
  for (let i = 0; i < 60; i++) {
    const m = buzon.find((t) => t.startsWith(`Para: ${correo}\n`))
    if (m) { buzon.splice(buzon.indexOf(m), 1); return m }
    await new Promise((r) => setTimeout(r, 50))
  }
  return null
}

const server = app.listen(0, '127.0.0.1')
await new Promise((r) => server.once('listening', r))
const base = `http://127.0.0.1:${server.address().port}/api`
const tag = `SES-${randomUUID().slice(0, 8)}`.toLowerCase()
const territories = []
const CLAVE = 'ClaveInicial2026'
let ip = 0
const nuevaIp = () => `10.30.${Math.floor(++ip / 250)}.${ip % 250 + 1}`

async function pedir(path, { method = 'GET', body, token, desde = nuevaIp() } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': desde, ...(token && { Authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: r.status, ...(await r.json()) }
}

const fallos = []
let total = 0
async function prueba(nombre, fn) {
  total++
  try { await fn(); escribir(`  ok  ${nombre}`) } catch (e) { fallos.push(nombre); escribir(`  FALLA  ${nombre}\n         ${e.message.split('\n').slice(0, 3).join(' ')}`) }
}

try {
  const [[nivel]] = await pool.query("SELECT id FROM niveles WHERE codigo='L2'")
  const [t] = await pool.query("INSERT INTO territorios(nombre,region,estado) VALUES (?,?,'abierta')", [tag, 'Pruebas'])
  territories.push(t.insertId)
  const hash = await hashContrasena(CLAVE)
  let n = 0
  async function cuenta({ rol = 'partner', estado = 'activo' } = {}) {
    const correo = `${tag}-${n++}@example.invalid`
    const [r] = await pool.query('INSERT INTO usuarios(correo,contrasena_hash,rol,estado) VALUES (?,?,?,?)', [correo, hash, rol, estado])
    if (rol !== 'direccion') await pool.query('INSERT INTO partners(codigo,usuario_id,nombre,nivel_id,territorio_id) VALUES (?,?,?,?,?)', [`E${r.insertId}`, r.insertId, tag, nivel.id, territories[0]])
    return { id: r.insertId, correo }
  }
  const login = (correo, contrasena = CLAVE) => pedir('/auth/login', { method: 'POST', body: { correo, contrasena } })
  const yo = (token) => pedir('/auth/yo', { token })
  const envejecer = (id, minutos) => pool.query('UPDATE sesiones SET ultima_actividad=LOCALTIMESTAMP(0) - make_interval(mins => ?::int) WHERE usuario_id=?', [minutos, id])

  escribir('Sesiones')
  await prueba('salir cierra solo esa sesión en el servidor', async () => {
    const u = await cuenta(); const a = (await login(u.correo)).token, b = (await login(u.correo)).token
    assert.equal((await pedir('/auth/salir', { method: 'POST', token: a })).status, 200)
    assert.equal((await yo(a)).status, 401)
    assert.equal((await yo(b)).status, 200)
  })
  await prueba('una sesión sin actividad deja de servir', async () => {
    const u = await cuenta(); const token = (await login(u.correo)).token
    await envejecer(u.id, env.inactividadMinutos + 6)
    assert.equal((await yo(token)).status, 401)
    assert.equal((await yo(token)).status, 401, 'no revive')
  })
  await prueba('la actividad mantiene viva la sesión', async () => {
    const u = await cuenta(); const token = (await login(u.correo)).token
    await envejecer(u.id, env.inactividadMinutos - 2)
    assert.equal((await yo(token)).status, 200)
    const [[s]] = await pool.query('SELECT FLOOR(EXTRACT(EPOCH FROM (LOCALTIMESTAMP(0) - ultima_actividad)))::int AS hace FROM sesiones WHERE usuario_id=?', [u.id])
    assert.ok(s.hace < 30, `última actividad hace ${s.hace} s`)
  })
  await prueba('un token sin sesión registrada no sirve', async () => {
    const u = await cuenta(); const token = (await login(u.correo)).token
    await pool.query('DELETE FROM sesiones WHERE usuario_id=?', [u.id])
    assert.equal((await yo(token)).status, 401)
  })

  escribir('Contraseña temporal')
  const admin = await cuenta({ rol: 'direccion' })
  async function tokenAdmin() {
    await login(admin.correo)
    const m = await correoPara(admin.correo)
    const codigo = m.match(/Tu código es (\d{6})/)[1]
    return (await pedir('/auth/codigo', { method: 'POST', body: { usuarioId: admin.id, codigo } })).token
  }
  async function activar() {
    const correo = `${tag}-nuevo-${n++}@example.invalid`
    const [p] = await pool.query(
      "INSERT INTO postulaciones(nombre,correo,telefono,territorio_id,experiencia,disponibilidad,consentimiento_version,consentimiento_fecha) VALUES (?,?,'999999999',?,'1_3','5_10','qa',LOCALTIMESTAMP(0))",
      [tag, correo, territories[0]])
    const r = await pedir(`/direccion/postulaciones/${p.insertId}/activar`, { method: 'POST', token: await tokenAdmin() })
    assert.equal(r.status, 200, r.error)
    const clave = (await correoPara(correo)).match(/contraseña temporal: (\S+)/)[1]
    return { id: r.dato.usuario_id, correo, clave }
  }
  await prueba('un Partner nuevo debe cambiarla antes de usar el portal', async () => {
    const u = await activar()
    const entrada = await login(u.correo, u.clave)
    assert.equal(entrada.usuario?.debeCambiarContrasena, true)
    assert.equal((await yo(entrada.token)).dato.debeCambiarContrasena, true)
    for (const ruta of ['/crm', '/perfil', '/etapas/cursos', '/academia/cursos']) {
      const r = await pedir(ruta, { token: entrada.token })
      assert.equal(r.status, 403, ruta)
      assert.equal(r.detalles?.codigo, 'cambiar_contrasena', ruta)
    }
    const cambio = await pedir('/auth/contrasena', { method: 'PATCH', token: entrada.token, body: { actual: u.clave, nueva: 'MiClavePropia2026' } })
    assert.equal(cambio.status, 200, cambio.error)
    assert.equal((await pedir('/crm', { token: cambio.token })).status, 200)
    assert.equal((await yo(cambio.token)).dato.debeCambiarContrasena, false)
  })
  await prueba('caduca si no se usa a tiempo', async () => {
    const u = await activar()
    await pool.query('UPDATE claves_temporales SET vence_en=LOCALTIMESTAMP(0) - make_interval(mins => 1) WHERE usuario_id=?', [u.id])
    const r = await login(u.correo, u.clave)
    assert.equal(r.status, 403); assert.match(r.error, /venció/)
    assert.equal((await login(u.correo, 'otra')).status, 401, 'sin la clave correcta no se revela')
  })
  await prueba('una cuenta normal no queda obligada', async () => {
    const u = await cuenta(); const r = await login(u.correo)
    assert.equal(r.usuario.debeCambiarContrasena, false)
  })

  escribir('Recuperación de contraseña')
  const recuperar = (correo, desde) => pedir('/auth/recuperar', { method: 'POST', desde, body: { correo } })
  const restablecer = (codigo, nueva) => pedir('/auth/restablecer', { method: 'POST', body: { codigo, nueva } })
  async function enlace(u) {
    assert.equal((await recuperar(u.correo)).status, 200)
    const m = await correoPara(u.correo)
    assert.ok(m, 'no llegó el correo')
    return m.match(/http:\/\/localhost:5173\/restablecer#codigo=([\w-]+)/)[1]
  }
  await prueba('responde igual exista o no la cuenta y no escribe a quien no debe', async () => {
    const u = await cuenta(), suspendida = await cuenta({ estado: 'suspendido' })
    const a = await recuperar(u.correo), b = await recuperar(`${tag}-nadie@example.invalid`), c = await recuperar(suspendida.correo)
    assert.deepEqual(b, a); assert.deepEqual(c, a); assert.equal(a.status, 200)
    assert.ok(await correoPara(u.correo))
    assert.equal(await correoPara(suspendida.correo), null)
  })
  await prueba('el enlace cambia la clave una sola vez, desbloquea y cierra sesiones', async () => {
    const u = await cuenta(); const anterior = (await login(u.correo)).token
    await pool.query('UPDATE usuarios SET bloqueado_hasta=LOCALTIMESTAMP(0) + make_interval(mins => 15), intentos_fallidos=5 WHERE id=?', [u.id])
    const codigo = await enlace(u)
    const r = await restablecer(codigo, 'ClaveRecuperada2026')
    assert.equal(r.status, 200, r.error)
    assert.equal((await yo(anterior)).status, 401)
    assert.equal((await login(u.correo)).status, 401)
    assert.equal((await login(u.correo, 'ClaveRecuperada2026')).status, 200)
    assert.equal((await restablecer(codigo, 'OtraClaveMas2026')).status, 400)
  })
  await prueba('una clave débil no gasta el enlace', async () => {
    const u = await cuenta(); const codigo = await enlace(u)
    assert.equal((await restablecer(codigo, 'corta1')).status, 400)
    assert.equal((await restablecer(codigo, 'ClaveRecuperada2026')).status, 200)
  })
  await prueba('el enlace vence y uno nuevo anula al anterior', async () => {
    const u = await cuenta(); const primero = await enlace(u), segundo = await enlace(u)
    assert.equal((await restablecer(primero, 'ClaveRecuperada2026')).status, 400)
    await pool.query('UPDATE recuperaciones SET expira_en=LOCALTIMESTAMP(0) - make_interval(mins => 1) WHERE usuario_id=?', [u.id])
    assert.equal((await restablecer(segundo, 'ClaveRecuperada2026')).status, 400)
  })
  await prueba('pedir varios enlaces a la vez deja uno solo vigente', async () => {
    for (let vuelta = 0; vuelta < 4; vuelta++) {
      const u = await cuenta()
      await Promise.all([recuperar(u.correo), recuperar(u.correo), recuperar(u.correo)])
      for (let i = 0; i < 3; i++) assert.ok(await correoPara(u.correo), 'faltan correos')
      const [[f]] = await pool.query('SELECT COUNT(*) AS total FROM recuperaciones WHERE usuario_id=?', [u.id])
      assert.equal(f.total, 1, `quedaron ${f.total} enlaces válidos`)
    }
  })
  await prueba('en la base solo queda la huella del enlace', async () => {
    const u = await cuenta(); const codigo = await enlace(u)
    const [filas] = await pool.query('SELECT * FROM recuperaciones WHERE usuario_id=?', [u.id])
    assert.equal(filas.length, 1); assert.ok(!JSON.stringify(filas).includes(codigo))
  })
  await prueba('rechaza datos que no son texto', async () => {
    for (const body of [{}, { codigo: 123, nueva: 'ClaveRecuperada2026' }, { codigo: ['x'], nueva: 'ClaveRecuperada2026' }]) {
      assert.equal((await pedir('/auth/restablecer', { method: 'POST', body })).status, 400)
    }
    assert.equal((await pedir('/auth/recuperar', { method: 'POST', body: { correo: ['a@b.pe'] } })).status, 400)
  })
  await prueba('no permite inundar de correos una cuenta', async () => {
    const u = await cuenta(); const estados = []
    for (let i = 0; i < 4; i++) estados.push((await recuperar(u.correo)).status)
    assert.deepEqual(estados, [200, 200, 200, 429])
  })

  escribir('Gestión de rangos')
  await prueba('el motivo demasiado largo se rechaza sin error del servidor', async () => {
    const u = await cuenta()
    const [[p]] = await pool.query('SELECT id FROM partners WHERE usuario_id=?', [u.id])
    const token = await tokenAdmin()
    assert.equal((await pedir(`/direccion/partners/${p.id}/nivel`, { method: 'PATCH', token, body: { nivel: 'L3', motivo: 'x'.repeat(400) } })).status, 400)
    assert.equal((await pedir(`/direccion/partners/${p.id}/nivel`, { method: 'PATCH', token, body: { nivel: 'L3', motivo: 'Resultados' } })).status, 200)
  })
} finally {
  console.log = escribir
  try {
    const [us] = await pool.query('SELECT id FROM usuarios WHERE correo LIKE ?', [`${tag}%`])
    const ids = us.map((u) => u.id)
    if (ids.length) {
      await pool.query('DELETE FROM codigos_verificacion WHERE usuario_id IN (?)', [ids])
      await pool.query('DELETE FROM historial_cambios WHERE usuario_id IN (?)', [ids])
    }
    if (territories.length) {
      await pool.query('DELETE FROM partners WHERE territorio_id IN (?)', [territories])
      await pool.query("DELETE FROM historial_cambios WHERE entidad='postulacion' AND entidad_id IN (SELECT id FROM postulaciones WHERE territorio_id IN (?))", [territories])
      await pool.query('DELETE FROM postulaciones WHERE territorio_id IN (?)', [territories])
    }
    if (ids.length) await pool.query('DELETE FROM usuarios WHERE id IN (?)', [ids])
    if (territories.length) await pool.query('DELETE FROM territorios WHERE id IN (?)', [territories])
  } finally {
    await new Promise((r) => server.close(r))
    await pool.end()
  }
}
if (fallos.length) { console.error(`FALLARON ${fallos.length} de ${total} pruebas de sesiones.`); process.exit(1) }
console.log(`OK: ${total} pruebas de sesiones y contraseñas.`)
