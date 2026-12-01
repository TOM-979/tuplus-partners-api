import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

// Recorre por HTTP lo que no cubren las otras pruebas: postulación, acceso, Dirección, CRM e integración.
process.env.ADMIN_PANEL_API_KEY = 'clave-de-prueba-solo-local'
process.env.REQUIERE_2FA_ROLES = 'direccion'
const { env } = await import('../src/config/env.js')
if (env.nodeEnv !== 'development' || !env.db.name.endsWith('_test')) throw Error('Solo en la base de pruebas.')
const { pool } = await import('../src/config/db.js')
const { app } = await import('../src/app.js')
const { abrirSesion } = await import('../src/utils/sesion.js')
const usuarioModel = await import('../src/models/usuarioModel.js')
const { hashContrasena } = await import('../src/services/authService.js')
const codigoModel = await import('../src/models/codigoModel.js')
const server = app.listen(0, '127.0.0.1')
await new Promise((r) => server.once('listening', r))
const base = `http://127.0.0.1:${server.address().port}/api`
const tag = `qa${randomUUID().slice(0, 8)}`
let n = 0
const ok = (c, m) => { assert(c, m); n++ }
const igual = (a, b, m) => { assert.deepEqual(a, b, m); n++ }
const reciente = (f, m) => ok(Math.abs(Date.now() - new Date(f).getTime()) < 120000, `${m}: ${f}`)
// Cada solicitud abre una sesión real con la clave que la cuenta tenga en ese momento
const credencial = async (usuario) => ({ Authorization: `Bearer ${await abrirSesion(await usuarioModel.buscarPorId(usuario.id))}` })
async function pedir(ruta, { metodo = 'GET', cuerpo, usuario, headers = {}, estado = 200 } = {}) {
  const r = await fetch(base + ruta, { method: metodo, headers: { 'Content-Type': 'application/json', ...(usuario ? await credencial(usuario) : {}), ...headers }, body: cuerpo ? JSON.stringify(cuerpo) : undefined })
  const datos = await r.json()
  assert([estado].flat().includes(r.status), `${metodo} ${ruta} -> ${r.status} ${JSON.stringify(datos)}`); n++
  return datos
}

try {
  const [t] = await pool.query('INSERT INTO territorios(nombre,region,estado) VALUES (?,?,?)', [tag, 'Pruebas', 'proximamente'])
  const clave = 'Clave-Prueba-2026'
  const correoDir = `${tag}.dir@example.invalid`
  const script = spawnSync(process.execPath, ['database/scripts/crearAdmin.js', correoDir, clave], { encoding: 'utf8', env: process.env })
  ok(script.status === 0 && /creada/.test(script.stdout), script.stdout + script.stderr)
  const repetir = spawnSync(process.execPath, ['database/scripts/crearAdmin.js', correoDir.toUpperCase(), clave], { encoding: 'utf8', env: process.env })
  ok(repetir.status === 0 && /actualizada/.test(repetir.stdout), repetir.stdout + repetir.stderr)
  const verif = spawnSync(process.execPath, ['database/scripts/verificar.js'], { encoding: 'utf8', env: process.env })
  ok(verif.status === 0 && /lista/.test(verif.stdout), verif.stdout + verif.stderr)

  // Acceso con doble verificación (el correo no distingue mayúsculas)
  const paso1 = await pedir('/auth/login', { metodo: 'POST', cuerpo: { correo: correoDir.toUpperCase(), contrasena: clave } })
  ok(paso1.requiereCodigo === true, 'pide código')
  await codigoModel.crear({ usuarioId: paso1.usuarioId, codigoHash: await hashContrasena('111111'), minutosValidez: -1 })
  await pool.query('UPDATE codigos_verificacion SET usado = TRUE WHERE usuario_id = ? AND id < (SELECT m FROM (SELECT MAX(id) AS m FROM codigos_verificacion) x)', [paso1.usuarioId])
  await pedir('/auth/codigo', { metodo: 'POST', cuerpo: { usuarioId: paso1.usuarioId, codigo: '111111' }, estado: 401 })
  await codigoModel.crear({ usuarioId: paso1.usuarioId, codigoHash: await hashContrasena('222222'), minutosValidez: 10 })
  await pedir('/auth/codigo', { metodo: 'POST', cuerpo: { usuarioId: paso1.usuarioId, codigo: '000000' }, estado: 401 })
  const sesion = await pedir('/auth/codigo', { metodo: 'POST', cuerpo: { usuarioId: paso1.usuarioId, codigo: '222222' } })
  ok(sesion.token && sesion.usuario.rol === 'direccion', 'sesión de Dirección')
  const dir = { id: paso1.usuarioId, rol: 'direccion' }

  // Territorio y postulación pública
  const postulacion = { nombre: 'Persona Prueba', correo: `${tag}@Example.invalid`, telefono: '900000000', territorioId: t.insertId, experiencia: '1_3', disponibilidad: '5_10', consentimiento: { privacidad: true, terminos: true, version: 'v1' } }
  await pedir('/postulaciones', { metodo: 'POST', cuerpo: postulacion, estado: 409 })
  const abierto = await pedir(`/direccion/territorios/${t.insertId}`, { metodo: 'PATCH', usuario: dir, cuerpo: { estado: 'abierta' } })
  ok(JSON.stringify(abierto).includes('abierta'), 'territorio abierto')
  const publicos = await pedir('/territorios')
  ok(publicos.datos.some((x) => x.nombre === tag && x.estado === 'abierta'), 'aparece en el catálogo público')
  igual((await pedir('/niveles')).datos.length, 7)
  await pedir('/postulaciones', { metodo: 'POST', cuerpo: postulacion, estado: 202 })
  // Repetir con el mismo correo responde igual, pero no crea otro expediente
  await pedir('/postulaciones', { metodo: 'POST', cuerpo: { ...postulacion, correo: postulacion.correo.toUpperCase() }, estado: 202 })

  // Revisión y activación
  const lista = (await pedir(`/direccion/postulaciones?territorioId=${t.insertId}`, { usuario: dir })).datos
  igual(lista.length, 1); ok(/^POST-\d{4}/.test(lista[0].codigo), lista[0].codigo); reciente(lista[0].creado_en, 'fecha en UTC')
  await pedir(`/direccion/postulaciones/${lista[0].id}`, { metodo: 'PATCH', usuario: dir, cuerpo: { estado: 'preseleccionado' } })
  await pedir(`/direccion/postulaciones/${lista[0].id}/activar`, { metodo: 'POST', usuario: dir, estado: [200, 201] })
  const partner = (await pedir('/direccion/partners', { usuario: dir })).datos.find((p) => p.territorio_id === t.insertId)
  ok(/^P-\d{3}/.test(partner.codigo) && partner.nivel === 'L2', JSON.stringify(partner))
  igual(Number(partner.es_lider_regional), 0)
  await pedir(`/direccion/partners/${partner.id}/nivel`, { metodo: 'PATCH', usuario: dir, cuerpo: { nivel: 'L6' } })
  await pedir(`/direccion/partners/${partner.id}/lider-regional`, { metodo: 'DELETE', usuario: dir })
  await pedir(`/direccion/partners/${partner.id}/nivel`, { metodo: 'PATCH', usuario: dir, cuerpo: { nivel: 'L3' } })
  ok((await pedir(`/direccion/historial/partner/${partner.id}`, { usuario: dir })).datos.length >= 4, 'historial')

  // El Partner entra, cambia su contraseña y usa el CRM y la academia
  await pool.query('UPDATE usuarios SET contrasena_hash = ? WHERE id = ?', [await hashContrasena(clave), partner.usuario_id])
  const entrada = await pedir('/auth/login', { metodo: 'POST', cuerpo: { correo: postulacion.correo, contrasena: clave } })
  ok(entrada.usuario.debeCambiarContrasena === true, 'el Partner nuevo debe cambiar su clave')
  ok(entrada.token && entrada.usuario.partner.codigo === partner.codigo, 'acceso del Partner')
  const socio = { id: partner.usuario_id, rol: 'partner' }
  await pedir('/auth/contrasena', { metodo: 'PATCH', usuario: socio, cuerpo: { actual: clave, nueva: `${clave}-2` } })
  ok((await usuarioModel.buscarPorId(socio.id)).debeCambiarContrasena === false, 'ya no tiene clave temporal')
  await pedir('/perfil', { usuario: socio }); await pedir('/perfil/historial', { usuario: socio })
  const op = await pedir('/crm', { metodo: 'POST', usuario: socio, cuerpo: { empresa: `${tag} SAC`, monto: 1500.5 }, estado: 201 })
  const opId = (op.dato ?? op).id
  const antes = (await pedir(`/crm/${opId}`, { usuario: socio })).dato ?? {}
  await pool.query("UPDATE oportunidades SET actualizado_en = '2020-01-01 00:00:00' WHERE id = ?", [opId])
  const despues = await pedir(`/crm/${opId}`, { metodo: 'PATCH', usuario: socio, cuerpo: { etapa: 'cierre', monto: 2000 } })
  reciente((despues.dato ?? despues).actualizado_en, 'actualizado_en cambia solo')
  ok(antes !== null, 'detalle')
  await pedir('/crm', { usuario: socio })
  await pedir('/crm/abc', { usuario: socio, estado: [400, 404] })
  await pedir('/etapas/empresas', { metodo: 'POST', usuario: socio, cuerpo: { nombre: `${tag} SAC` }, estado: 201 })
  await pedir('/etapas/empresas', { metodo: 'POST', usuario: socio, cuerpo: { nombre: `${tag} sac` }, estado: 409 })
  await pedir(`/etapas/oportunidades/${opId}/seguimientos`, { metodo: 'POST', usuario: socio, cuerpo: { tipo: 'llamada', detalle: 'Llamar', fecha: '2026-12-15' }, estado: 201 })
  const seg = (await pedir(`/etapas/oportunidades/${opId}/seguimientos`, { usuario: socio })).dato
  ok(String(seg[0].fecha).startsWith('2026-12-15'), `fecha sin desfase: ${seg[0].fecha}`)

  const curso = (await pedir('/etapas/cursos', { metodo: 'POST', usuario: dir, estado: 201, cuerpo: { titulo: `${tag} curso`, nivelId: 'L1', minimo: 50, lecciones: [{ titulo: 'Uno', tipo: 'lectura', contenido: 'Texto' }], preguntas: [{ texto: '¿?', opciones: ['A', 'B'], correcta: 0 }] } })).dato
  await pedir(`/etapas/cursos/${curso.id}`, { metodo: 'PATCH', usuario: dir, cuerpo: { publicado: true } })
  ok((await pedir('/academia/cursos', { usuario: socio })).datos?.length !== 0, 'cursos del Partner')
  const detalle = (await pedir(`/academia/cursos/${curso.id}`, { usuario: socio }))
  const leccion = (detalle.dato ?? detalle).lecciones[0]
  await pedir(`/academia/lecciones/${leccion.id}/completar`, { metodo: 'POST', usuario: socio, estado: [200, 201] })
  await pedir(`/academia/lecciones/${leccion.id}/completar`, { metodo: 'POST', usuario: socio, estado: [200, 201] })
  igual((await pedir('/etapas/cursos', { usuario: socio })).dato.find((c) => c.id === curso.id).lecciones_completadas, 1)
  await pedir(`/etapas/cursos/${curso.id}/evaluar`, { metodo: 'POST', usuario: socio, cuerpo: { respuestas: [0] }, estado: 201 })
  const cert = (await pedir('/etapas/certificados', { usuario: socio })).dato[0]
  igual((await pedir(`/certificados/verificar/${cert.codigo.toUpperCase()}`)).valido, true)

  const com = { oportunidadId: opId, monto: 100, sustento: 'Prueba' }
  await pedir('/etapas/comisiones', { metodo: 'POST', usuario: dir, cuerpo: com, estado: 201 })
  await pedir('/etapas/comisiones', { metodo: 'POST', usuario: dir, cuerpo: com, estado: 409 })
  ok((await pedir('/etapas/gestion', { usuario: dir })).dato.pendientes.length >= 1, 'pendientes')

  const resumen = await pedir('/direccion/resumen', { usuario: dir })
  const r = resumen.dato ?? resumen
  ok(Number(r.postulaciones.aprobadas) >= 1 && Number(r.partners.activos) >= 1, JSON.stringify(r))
  const reportes = await pedir('/direccion/reportes', { usuario: dir })
  const rep = reportes.dato ?? reportes
  ok(/^\d{4}-\d{2}$/.test(rep.porMes[0].mes), JSON.stringify(rep.porMes))
  ok(Number(rep.porTerritorio.find((x) => x.territorio === tag).monto_total) === 2000, 'monto por territorio')

  const llave = { 'X-Api-Key': process.env.ADMIN_PANEL_API_KEY }
  ok((await pedir('/integracion/partners', { headers: llave })).datos.some((p) => p.es_lider_regional === false), 'integración')
  await pedir('/integracion/postulaciones', { headers: llave })

  // Bloqueo de la cuenta tras 5 intentos fallidos
  for (let i = 0; i < 5; i++) await pedir('/auth/login', { metodo: 'POST', cuerpo: { correo: correoDir, contrasena: 'mala' }, estado: 401 })
  // La cuenta bloqueada responde igual que una clave errada, para no revelar que existe
  await pedir('/auth/login', { metodo: 'POST', cuerpo: { correo: correoDir, contrasena: clave }, estado: 401 })
  ok(new Date((await usuarioModel.buscarPorId(dir.id)).bloqueado_hasta) > new Date(), 'la cuenta quedó bloqueada')
  console.log(`OK: ${n} comprobaciones del recorrido de la API.`)
} finally {
  await new Promise((r) => server.close(r))
  await pool.end()
}
