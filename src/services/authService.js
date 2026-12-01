import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { env } from '../config/env.js'
import { AppError } from '../utils/AppError.js'
import { generarCodigo } from '../utils/token.js'
import { abrirSesion } from '../utils/sesion.js'
import { validarContrasenaNueva } from '../utils/contrasena.js'
import * as sesionModel from '../models/sesionModel.js'
import * as claveTemporalModel from '../models/claveTemporalModel.js'
import { enviarCorreo } from '../utils/correo.js'
import * as usuarioModel from '../models/usuarioModel.js'
import * as codigoModel from '../models/codigoModel.js'

export const hashContrasena = (texto) => bcrypt.hash(texto, 10)
const compararContrasena = (texto, hash) => bcrypt.compare(texto, hash)
// Se compara contra este hash cuando el correo no existe, para que la respuesta tarde lo mismo
const HASH_SENUELO = bcrypt.hashSync(randomUUID(), 10)
const INTENTOS_POR_CODIGO = 5

function publico(usuario) {
  return {
    id: usuario.id, correo: usuario.correo, rol: usuario.rol,
    partner: usuario.partner || null,
    debeCambiarContrasena: !!usuario.debeCambiarContrasena,
  }
}

// Paso 1: correo + contraseña. Si el rol necesita doble verificación, no entrega token todavía.
export async function iniciarSesion({ correo, contrasena }) {
  if (typeof correo !== 'string' || typeof contrasena !== 'string' || !correo || !contrasena) throw new AppError(400, 'Escribe tu correo y tu contraseña.')
  const usuario = await usuarioModel.buscarPorCorreo(correo)
  // Una sola respuesta para cuenta inexistente, clave errada o cuenta bloqueada: no revela qué correos existen
  // ni confirma una contraseña acertada mientras dura el bloqueo
  const credencialesInvalidas = () => new AppError(401, 'Correo o contraseña incorrectos. Si fallaste varias veces, espera 15 minutos antes de reintentar.')
  const coincide = await compararContrasena(contrasena, usuario?.contrasena_hash || HASH_SENUELO)
  const bloqueada = usuario?.bloqueado_hasta && new Date(usuario.bloqueado_hasta) > new Date()
  if (!usuario || !coincide) {
    if (usuario && !bloqueada) await usuarioModel.registrarIntentoFallido(usuario.id)
    throw credencialesInvalidas()
  }
  if (bloqueada) throw credencialesInvalidas()
  if (usuario.estado !== 'activo') throw new AppError(403, 'Esta cuenta está suspendida. Contacta a Dirección.')

  if (await claveTemporalModel.vencida(usuario.id)) {
    const vencida = new AppError(403, 'Tu contraseña temporal venció. Usa "¿Olvidaste tu contraseña?" para crear una nueva.')
    vencida.publico = true
    throw vencida
  }

  if (env.requiere2faRoles.includes(usuario.rol)) {
    const codigo = generarCodigo(6)
    const codigoHash = await hashContrasena(codigo)
    await codigoModel.crear({ usuarioId: usuario.id, codigoHash, minutosValidez: 10 })
    await enviarCorreo({
      para: usuario.correo,
      asunto: 'Tu código de acceso al Portal TUPLUS Partners',
      texto: `Tu código es ${codigo}. Vence en 10 minutos. Si no fuiste tú, ignora este correo.`,
    })
    return { requiereCodigo: true, usuarioId: usuario.id }
  }

  await usuarioModel.registrarAccesoCorrecto(usuario.id)
  const completo = await usuarioModel.buscarPorId(usuario.id)
  return { requiereCodigo: false, token: await abrirSesion(usuario), usuario: publico(completo) }
}

// Paso 2 (solo roles con 2FA): confirma el código de un solo uso y entrega el token
export async function confirmarCodigo({ usuarioId, codigo }) {
  const id = Number(usuarioId)
  if (!Number.isInteger(id) || id < 1 || !/^\d{6}$/.test(String(codigo ?? ''))) throw new AppError(400, 'Escribe el código de 6 dígitos.')
  const vencido = () => new AppError(401, 'El código venció o no existe. Vuelve a iniciar sesión.')
  const pendiente = await codigoModel.buscarVigente(id)
  if (!pendiente) throw vencido()
  // El intento se descuenta antes de comparar: solicitudes simultáneas no superan el máximo
  if (!await codigoModel.reservarIntento(pendiente.id, INTENTOS_POR_CODIGO)) {
    throw new AppError(429, 'Demasiados intentos. Vuelve a iniciar sesión para recibir un código nuevo.')
  }
  if (!await compararContrasena(String(codigo), pendiente.codigo_hash)) throw new AppError(401, 'El código no es correcto.')
  if (!await codigoModel.marcarUsado(pendiente.id)) throw vencido()

  const usuario = await usuarioModel.buscarPorId(id)
  if (!usuario || usuario.estado !== 'activo') throw new AppError(403, 'Esta cuenta está suspendida. Contacta a Dirección.')
  await usuarioModel.registrarAccesoCorrecto(id)
  return { token: await abrirSesion(usuario), usuario: publico(usuario) }
}

export async function salir(sesionId) {
  await sesionModel.eliminar(sesionId)
  return { mensaje: 'Sesión cerrada.' }
}

export async function quienSoy(usuario) {
  return publico(usuario)
}

export async function cambiarMiContrasena(usuario, { actual, nueva }) {
  const invalida = (campo, mensaje) => new AppError(400, mensaje, { campo })
  if (typeof actual !== 'string' || !actual) throw invalida('actual', 'Escribe tu contraseña actual.')
  // 400 y no 401: la sesión es válida, lo que está mal es el dato
  if (!await compararContrasena(actual, usuario.contrasena_hash)) throw invalida('actual', 'Tu contraseña actual no es correcta.')
  validarContrasenaNueva(nueva)
  if (nueva === actual) throw invalida('nueva', 'La nueva contraseña debe ser distinta de la actual.')

  const contrasenaHash = await hashContrasena(nueva)
  await usuarioModel.cambiarContrasena(usuario.id, contrasenaHash)
  await claveTemporalModel.quitar(usuario.id)
  // Las demás sesiones quedan cerradas; esta continúa con un token nuevo
  await sesionModel.eliminarDeUsuario(usuario.id)
  return { mensaje: 'Tu contraseña se cambió correctamente.', token: await abrirSesion({ ...usuario, contrasena_hash: contrasenaHash }) }
}
