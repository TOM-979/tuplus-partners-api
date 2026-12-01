import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

// Vulnerabilidades corregidas. La ejecuta tests/correr.mjs contra la base aparte.
process.env.SMTP_USER = ''; process.env.SMTP_PASS = ''; process.env.BREVO_API_KEY = '' // las pruebas nunca envían correos reales
process.env.TRUST_PROXY = '1' // cada escenario usa su propia IP, para no compartir los límites de intentos
process.env.ADMIN_PANEL_API_KEY = 'clave-de-prueba-del-panel'
const { env } = await import('../src/config/env.js')
if (env.nodeEnv !== 'development' || !['localhost', '127.0.0.1'].includes(env.db.host)) throw Error('Las pruebas requieren una base local de desarrollo.')
const { pool } = await import('../src/config/db.js')
const { app } = await import('../src/app.js')
const { hashContrasena } = await import('../src/services/authService.js')

const server = app.listen(0, '127.0.0.1')
await new Promise((r) => server.once('listening', r))
const base = `http://127.0.0.1:${server.address().port}/api`
const tag = `SEG-${randomUUID().slice(0, 8)}`
const users = [], partners = [], territories = [], postulaciones = []
const CLAVE = 'ClaveInicial2026'
let ip = 0
const nuevaIp = () => `10.20.${Math.floor(++ip / 250)}.${ip % 250 + 1}`

async function pedir(path, { method = 'GET', body, token, desde = nuevaIp(), headers = {} } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': desde, ...(token && { Authorization: `Bearer ${token}` }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: r.status, ...(await r.json()) }
}

const fallos = []
let total = 0
async function prueba(nombre, fn) {
  total++
  try { await fn(); console.log(`  ok  ${nombre}`) } catch (e) { fallos.push(nombre); console.log(`  FALLA  ${nombre}\n         ${e.message.split('\n').slice(0, 3).join(' ')}`) }
}

try {
  const [[nivel]] = await pool.query("SELECT id FROM niveles WHERE codigo='L2'")
  for (let i = 0; i < 2; i++) {
    const [r] = await pool.query("INSERT INTO territorios(nombre,region,estado) VALUES (?,?,'abierta')", [`${tag}-${i}`, 'Pruebas'])
    territories.push(r.insertId)
  }
  const hash = await hashContrasena(CLAVE)
  async function cuenta(rol, territorio, { conPartner = rol !== 'direccion', estado = 'activo' } = {}) {
    const correo = `${tag}-${users.length}@example.invalid`.toLowerCase()
    const [r] = await pool.query('INSERT INTO usuarios(correo,contrasena_hash,rol,estado) VALUES (?,?,?,?)', [correo, hash, rol, estado])
    users.push(r.insertId)
    const u = { id: r.insertId, correo, rol }
    if (conPartner) {
      const [p] = await pool.query('INSERT INTO partners(codigo,usuario_id,nombre,nivel_id,territorio_id) VALUES (?,?,?,?,?)', [`S${r.insertId}`, r.insertId, tag, nivel.id, territorio])
      partners.push(p.insertId)
      u.partnerId = p.insertId
    }
    return u
  }
  async function entrar(u, contrasena = CLAVE) {
    const r = await pedir('/auth/login', { method: 'POST', body: { correo: u.correo, contrasena } })
    if (!r.requiereCodigo) return r.token
    const [[c]] = await pool.query('SELECT id FROM codigos_verificacion WHERE usuario_id=? ORDER BY id DESC LIMIT 1', [u.id])
    await pool.query('UPDATE codigos_verificacion SET codigo_hash=? WHERE id=?', [await hashContrasena('123456'), c.id])
    return (await pedir('/auth/codigo', { method: 'POST', body: { usuarioId: u.id, codigo: '123456' } })).token
  }
  async function postulacion(territorio) {
    const correo = `${tag}-post-${postulaciones.length}@example.invalid`.toLowerCase()
    const [r] = await pool.query(
      "INSERT INTO postulaciones(nombre,correo,telefono,territorio_id,experiencia,disponibilidad,consentimiento_version,consentimiento_fecha) VALUES (?,?,'999999999',?,'1_3','5_10','qa',LOCALTIMESTAMP(0))",
      [tag, correo, territorio])
    postulaciones.push(r.insertId)
    return { id: r.insertId, correo }
  }

  const admin = await cuenta('direccion')
  const lider = await cuenta('lider_regional', territories[0])
  const propio = await cuenta('partner', territories[0])
  const ajeno = await cuenta('partner', territories[1])
  const sinTerritorio = await cuenta('lider_regional', null, { conPartner: false })
  const postAjena = await postulacion(territories[1])
  const tAdmin = await entrar(admin), tLider = await entrar(lider), tSinTerritorio = await entrar(sinTerritorio)

  console.log('Alcance por territorio')
  await prueba('un Líder ve el historial de su territorio', async () => {
    assert.equal((await pedir(`/direccion/historial/partner/${propio.partnerId}`, { token: tLider })).status, 200)
  })
  await prueba('un Líder no ve historiales de otro territorio', async () => {
    for (const ruta of [`partner/${ajeno.partnerId}`, `postulacion/${postAjena.id}`, `territorio/${territories[1]}`, `usuario/${admin.id}`, 'constructor/1']) {
      assert.equal((await pedir(`/direccion/historial/${ruta}`, { token: tLider })).status, 403, ruta)
    }
  })
  await prueba('Dirección ve cualquier historial', async () => {
    assert.equal((await pedir(`/direccion/historial/partner/${ajeno.partnerId}`, { token: tAdmin })).status, 200)
  })
  await prueba('un Líder sin territorio no ve nada', async () => {
    for (const ruta of ['postulaciones', 'partners', 'resumen', 'reportes', `historial/partner/${ajeno.partnerId}`]) {
      assert.equal((await pedir(`/direccion/${ruta}`, { token: tSinTerritorio })).status, 403, ruta)
    }
  })

  console.log('Postulación pública')
  await prueba('limita los envíos desde una misma red', async () => {
    const desde = nuevaIp(), estados = []
    for (let i = 0; i < 11; i++) estados.push((await pedir('/postulaciones', { method: 'POST', desde, body: {} })).status)
    assert.deepEqual(estados, [...Array(10).fill(400), 429])
    assert.equal((await pedir('/postulaciones', { method: 'POST', body: {} })).status, 400, 'otra red no queda bloqueada')
  })

  console.log('Contraseña y sesiones')
  await prueba('rechaza datos que no son texto y contraseñas débiles', async () => {
    const u = await cuenta('partner', territories[0]); const token = await entrar(u)
    for (const body of [{}, { actual: 123, nueva: 'OtraClave2026' }, { actual: CLAVE, nueva: ['a1', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'] }, { actual: CLAVE, nueva: 'corta1' }, { actual: CLAVE, nueva: 'sinnumeros-aqui' }, { actual: CLAVE, nueva: '1234567890' }, { actual: CLAVE, nueva: CLAVE }, { actual: CLAVE, nueva: `a1${'x'.repeat(80)}` }, { actual: 'equivocada', nueva: 'OtraClave2026' }]) {
      const r = await pedir('/auth/contrasena', { method: 'PATCH', token, body })
      assert.equal(r.status, 400, JSON.stringify(body))
    }
  })
  await prueba('cambiar la contraseña cierra las demás sesiones y entrega un token nuevo', async () => {
    const u = await cuenta('partner', territories[0]); const una = await entrar(u), otra = await entrar(u)
    const r = await pedir('/auth/contrasena', { method: 'PATCH', token: una, body: { actual: CLAVE, nueva: 'OtraClave2026' } })
    assert.equal(r.status, 200)
    assert.equal((await pedir('/auth/yo', { token: otra })).status, 401, 'la otra sesión sigue abierta')
    assert.equal((await pedir('/auth/yo', { token: una })).status, 401, 'el token anterior sigue sirviendo')
    assert.equal((await pedir('/auth/yo', { token: r.token })).status, 200, 'el token nuevo no sirve')
  })
  await prueba('un token no expone el hash de la contraseña', async () => {
    const datos = JSON.parse(Buffer.from((await entrar(propio)).split('.')[1], 'base64url'))
    assert.ok(!JSON.stringify(datos).includes(hash.slice(7)))
  })

  console.log('Inicio de sesión')
  const login = (correo, contrasena) => pedir('/auth/login', { method: 'POST', body: { correo, contrasena } })
  await prueba('no revela si una cuenta existe, está suspendida o bloqueada', async () => {
    const suspendida = await cuenta('partner', territories[0], { estado: 'suspendido' })
    const bloqueada = await cuenta('partner', territories[0])
    await pool.query('UPDATE usuarios SET bloqueado_hasta=LOCALTIMESTAMP(0) + make_interval(mins => 15) WHERE id=?', [bloqueada.id])
    const respuestas = [await login('nadie-seg@example.invalid', 'x'), await login(propio.correo, 'x'), await login(suspendida.correo, 'x'), await login(bloqueada.correo, 'x'), await login(bloqueada.correo, CLAVE)]
    for (const r of respuestas) assert.deepEqual(r, respuestas[0])
    assert.equal(respuestas[0].status, 401)
    assert.equal((await login(suspendida.correo, CLAVE)).status, 403, 'con la clave correcta sí se explica la suspensión')
  })
  await prueba('sigue bloqueando tras 5 fallos y el contador no se desborda', async () => {
    const u = await cuenta('partner', territories[0])
    for (let i = 0; i < 5; i++) await login(u.correo, 'x')
    assert.equal((await login(u.correo, CLAVE)).status, 401)
    await pool.query('UPDATE usuarios SET intentos_fallidos=255, bloqueado_hasta=NULL WHERE id=?', [u.id])
    assert.equal((await login(u.correo, 'x')).status, 401)
  })

  console.log('Código de doble verificación')
  async function conCodigo() {
    const u = await cuenta('direccion')
    await pool.query('INSERT INTO codigos_verificacion(usuario_id,codigo_hash,expira_en) VALUES (?,?,LOCALTIMESTAMP(0) + make_interval(mins => 10))', [u.id, await hashContrasena('654321')])
    return u
  }
  const probar = (usuarioId, codigo, desde) => pedir('/auth/codigo', { method: 'POST', desde, body: { usuarioId, codigo } })
  await prueba('solicitudes simultáneas no superan los 5 intentos', async () => {
    const u = await conCodigo()
    const r = await Promise.all(Array.from({ length: 9 }, () => probar(u.id, '000000')))
    assert.equal(r.filter((x) => x.status === 401).length, 5)
    assert.equal(r.filter((x) => x.status === 429).length, 4)
  })
  await prueba('un código correcto solo sirve una vez, aun en paralelo', async () => {
    const u = await conCodigo()
    const r = await Promise.all([probar(u.id, '654321'), probar(u.id, '654321'), probar(u.id, '654321')])
    assert.equal(r.filter((x) => x.status === 200).length, 1)
  })
  await prueba('escribir el identificador de otra forma no esquiva el límite por cuenta', async () => {
    const u = await conCodigo()
    const formas = [u.id, `${u.id}`, `0${u.id}`, `00${u.id}`, ` ${u.id}`, `${u.id} `, `${u.id}.0`, `+${u.id}`, `000${u.id}`, `0000${u.id}`]
    for (const f of formas) await probar(f, '000000')
    assert.match((await probar(`00000${u.id}`, '000000')).error, /con esta cuenta/)
  })

  console.log('Correos')
  await prueba('en producción sin proveedor, el envío falla en vez de fingir que salió', async () => {
    const { enviarCorreo } = await import('../src/utils/correo.js')
    const antes = env.esProduccion; env.esProduccion = true
    try { await assert.rejects(enviarCorreo({ para: 'a@example.invalid', asunto: 'x', texto: 'y' }), { status: 503 }) } finally { env.esProduccion = antes }
  })
  await prueba('con proveedor, el mensaje sale con destinatario, asunto y texto', async () => {
    const { crearTransporte, entregar } = await import('../src/utils/correo.js')
    const transporte = crearTransporte({ streamTransport: true, buffer: true })
    const r = await entregar(transporte, 'portal@example.invalid', { para: 'a@example.invalid', asunto: 'Prueba', texto: 'Hola' })
    const crudo = r.message.toString()
    for (const parte of ['To: a@example.invalid', 'From: portal@example.invalid', 'Subject: Prueba', 'Hola']) assert.ok(crudo.includes(parte), parte)
  })
  // Brevo envía por HTTPS: sirve donde el alojamiento bloquea los puertos de correo. Solo se reemplaza la red externa.
  async function conBrevo(brevo, respuesta, fn) {
    const { enviarCorreo } = await import('../src/utils/correo.js')
    const antes = { produccion: env.esProduccion, brevo: env.brevo, fetch: globalThis.fetch }
    const salidas = []
    env.esProduccion = true; env.brevo = brevo
    globalThis.fetch = async (url, opciones) => { salidas.push({ url: String(url), ...opciones }); return respuesta() }
    try { await fn(() => enviarCorreo({ para: 'a@example.invalid', asunto: 'Prueba', texto: 'Hola' }), salidas) }
    finally { env.esProduccion = antes.produccion; env.brevo = antes.brevo; globalThis.fetch = antes.fetch }
  }
  const BREVO = { apiKey: 'clave-de-prueba', desde: 'portal@example.invalid' }
  await prueba('con Brevo, el mensaje sale por HTTPS con remitente, destinatario, asunto y texto', async () => {
    await conBrevo(BREVO, () => new Response('{"messageId":"1"}', { status: 201 }), async (enviar, salidas) => {
      await enviar()
      assert.equal(salidas.length, 1)
      const [s] = salidas
      assert.equal(s.url, 'https://api.brevo.com/v3/smtp/email')
      assert.equal(s.method, 'POST')
      assert.equal(s.headers['api-key'], 'clave-de-prueba')
      assert.deepEqual(JSON.parse(s.body), { sender: { name: 'TUPLUS Partners', email: 'portal@example.invalid' }, to: [{ email: 'a@example.invalid' }], subject: 'Prueba', textContent: 'Hola' })
      assert.ok(s.signal, 'sin límite de espera')
    })
  })
  await prueba('si Brevo rechaza el envío o no responde, falla con aviso', async () => {
    await conBrevo(BREVO, () => new Response('{"code":"unauthorized"}', { status: 401 }), async (enviar) => assert.rejects(enviar(), { status: 503, publico: true }))
    await conBrevo(BREVO, () => { throw new Error('sin red') }, async (enviar) => assert.rejects(enviar(), { status: 503, publico: true }))
  })
  await prueba('con Brevo sin remitente no se intenta enviar', async () => {
    await conBrevo({ ...BREVO, desde: '' }, () => new Response('{}', { status: 201 }), async (enviar, salidas) => {
      await assert.rejects(enviar(), { status: 503 })
      assert.equal(salidas.length, 0)
    })
  })
  await prueba('si el correo de activación falla, no queda una cuenta sin acceso', async () => {
    const p = await postulacion(territories[0])
    const antes = env.esProduccion; env.esProduccion = true
    let r
    try { r = await pedir(`/direccion/postulaciones/${p.id}/activar`, { method: 'POST', token: tAdmin }) } finally { env.esProduccion = antes }
    assert.equal(r.status, 503); assert.match(r.error, /correo/i)
    const [[u]] = await pool.query('SELECT COUNT(*) AS n FROM usuarios WHERE correo=?', [p.correo])
    const [[fila]] = await pool.query('SELECT estado FROM postulaciones WHERE id=?', [p.id])
    assert.deepEqual([u.n, fila.estado], [0, 'recibida'])
    const bien = await pedir(`/direccion/postulaciones/${p.id}/activar`, { method: 'POST', token: tAdmin })
    assert.equal(bien.status, 200, bien.error)
  })

  console.log('Integración con el AdminPanel')
  await prueba('limita los intentos con clave equivocada', async () => {
    const desde = nuevaIp(); let ultimo
    assert.equal((await pedir('/integracion/partners', { headers: { 'X-Api-Key': env.adminPanelApiKey } })).status, 200)
    for (let i = 0; i < 11; i++) ultimo = await pedir('/integracion/partners', { desde, headers: { 'X-Api-Key': 'mala' } })
    assert.equal(ultimo.status, 429)
  })
} finally {
  try {
    // Incluye lo que haya creado la API (cuentas activadas) aunque una prueba haya fallado
    const [restos] = await pool.query('SELECT id FROM usuarios WHERE correo LIKE ?', [`${tag}%`])
    users.push(...restos.map((u) => u.id))
    if (territories.length) {
      const [p] = await pool.query('SELECT id FROM partners WHERE territorio_id IN (?)', [territories])
      partners.push(...p.map((x) => x.id))
    }
    if (users.length) {
      await pool.query('DELETE FROM codigos_verificacion WHERE usuario_id IN (?)', [users])
      await pool.query('DELETE FROM historial_cambios WHERE usuario_id IN (?)', [users])
    }
    if (partners.length) await pool.query('DELETE FROM partners WHERE id IN (?)', [partners])
    if (postulaciones.length) {
      await pool.query("DELETE FROM historial_cambios WHERE entidad='postulacion' AND entidad_id IN (?)", [postulaciones])
      await pool.query('DELETE FROM postulaciones WHERE id IN (?)', [postulaciones])
    }
    if (users.length) await pool.query('DELETE FROM usuarios WHERE id IN (?)', [users])
    if (territories.length) await pool.query('DELETE FROM territorios WHERE id IN (?)', [territories])
  } finally {
    await new Promise((r) => server.close(r))
    await pool.end()
  }
}
if (fallos.length) { console.error(`FALLARON ${fallos.length} de ${total} pruebas de seguridad.`); process.exit(1) }
console.log(`OK: ${total} pruebas de seguridad.`)
