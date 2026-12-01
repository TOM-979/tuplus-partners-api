import { createHash, randomBytes } from 'node:crypto'
import { env } from '../config/env.js'
import { pool, enTransaccion } from '../config/db.js'
import { AppError } from '../utils/AppError.js'
import { enviarCorreo } from '../utils/correo.js'
import { validarContrasenaNueva } from '../utils/contrasena.js'
import * as usuarioModel from '../models/usuarioModel.js'
import * as sesionModel from '../models/sesionModel.js'
import * as claveTemporalModel from '../models/claveTemporalModel.js'
import { hashContrasena } from './authService.js'

const MINUTOS_DE_VIGENCIA = 30
const RESPUESTA = { mensaje: 'Si ese correo tiene una cuenta activa, te enviamos un enlace para crear una nueva contraseña.' }
const huellaDe = (codigo) => createHash('sha256').update(codigo).digest('hex')

async function enviarEnlace(correo) {
  const usuario = await usuarioModel.buscarPorCorreo(correo)
  if (!usuario || usuario.estado !== 'activo') return
  const codigo = randomBytes(32).toString('base64url')
  await enTransaccion(async (conexion) => {
    // Solicitudes simultáneas de la misma cuenta se atienden de una en una: sin esto PostgreSQL deja varios enlaces vivos
    await conexion.query('SELECT id FROM usuarios WHERE id = ? FOR NO KEY UPDATE', [usuario.id])
    await conexion.query('DELETE FROM recuperaciones WHERE usuario_id = ?', [usuario.id]) // solo vale el último enlace
    await conexion.query(
      'INSERT INTO recuperaciones (usuario_id, huella, expira_en) VALUES (?, ?, LOCALTIMESTAMP(0) + make_interval(mins => ?::int))',
      [usuario.id, huellaDe(codigo), MINUTOS_DE_VIGENCIA])
  })
  // El código va después de "#": el navegador no lo envía a ningún servidor
  await enviarCorreo({
    para: usuario.correo,
    asunto: 'Crea una nueva contraseña del Portal TUPLUS Partners',
    texto: `Para crear una nueva contraseña abre este enlace (vence en ${MINUTOS_DE_VIGENCIA} minutos y sirve una sola vez):\n${env.portalUrl}/restablecer#codigo=${codigo}\n\nSi no lo pediste, ignora este correo: tu contraseña sigue igual.`,
  })
}

// Responde enseguida y siempre igual: ni el mensaje ni el tiempo revelan si la cuenta existe
export function solicitar({ correo } = {}) {
  if (typeof correo !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correo.trim()) || correo.length > 160) {
    throw new AppError(400, 'Escribe un correo con el formato usuario@dominio.com.')
  }
  enviarEnlace(correo.trim().toLowerCase()).catch((e) => console.error('No se pudo enviar el enlace de recuperación:', e.message))
  return RESPUESTA
}

export async function restablecer({ codigo, nueva } = {}) {
  const invalido = () => new AppError(400, 'El enlace venció o ya se usó. Pide uno nuevo.', { campo: 'codigo' })
  if (typeof codigo !== 'string' || codigo.length < 20 || codigo.length > 100) throw invalido()
  validarContrasenaNueva(nueva) // antes de gastar el enlace
  const [[r]] = await pool.query(
    `SELECT r.id, r.usuario_id FROM recuperaciones r JOIN usuarios u ON u.id = r.usuario_id
     WHERE r.huella = ? AND r.usado = FALSE AND r.expira_en > LOCALTIMESTAMP(0) AND u.estado = 'activo'`,
    [huellaDe(codigo)])
  if (!r) throw invalido()
  const contrasenaHash = await hashContrasena(nueva)
  await enTransaccion(async (conexion) => {
    const [uso] = await conexion.query('UPDATE recuperaciones SET usado = TRUE WHERE id = ? AND usado = FALSE', [r.id])
    if (uso.affectedRows !== 1) throw invalido()
    await conexion.query('UPDATE usuarios SET contrasena_hash = ?, intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = ?', [contrasenaHash, r.usuario_id])
    await claveTemporalModel.quitar(r.usuario_id, conexion)
    await sesionModel.eliminarDeUsuario(r.usuario_id, conexion)
  })
  return { mensaje: 'Tu contraseña se cambió. Ya puedes iniciar sesión.' }
}
