import { AppError } from '../utils/AppError.js'
import { verificarSesion, huellaSesion } from '../utils/token.js'
import { env } from '../config/env.js'
import * as sesionModel from '../models/sesionModel.js'
import * as usuarioModel from '../models/usuarioModel.js'

// Margen sobre el plazo del portal, que avisa de la actividad cada pocos minutos
const MARGEN_MINUTOS = 5

// Exige un token de sesión válido y carga al usuario (con su Partner, si tiene) en req.usuario
async function comprobarSesion(req, next, { permitirClaveTemporal }) {
  const encabezado = req.headers.authorization || ''
  const token = encabezado.startsWith('Bearer ') ? encabezado.slice(7) : null
  if (!token) return next(new AppError(401, 'Debes iniciar sesión.'))

  let datos
  try {
    datos = verificarSesion(token)
  } catch {
    return next(new AppError(401, 'Tu sesión no es válida o venció. Inicia sesión de nuevo.'))
  }

  const usuario = await usuarioModel.buscarPorId(datos.usuarioId)
  if (!usuario || usuario.estado !== 'activo') return next(new AppError(401, 'Tu cuenta no está activa.'))

  if (datos.h !== huellaSesion(usuario.contrasena_hash)) return next(new AppError(401, 'Tu sesión ya no es válida. Inicia sesión de nuevo.'))

  if (!datos.sid || !await sesionModel.usar(datos.sid, usuario.id, env.inactividadMinutos + MARGEN_MINUTOS)) {
    return next(new AppError(401, 'Tu sesión venció. Inicia sesión de nuevo.'))
  }
  if (usuario.debeCambiarContrasena && !permitirClaveTemporal) {
    return next(new AppError(403, 'Antes de continuar, cambia la contraseña temporal.', { codigo: 'cambiar_contrasena' }))
  }

  req.usuario = usuario
  req.sesionId = datos.sid
  next()
}

export const autenticar = (req, _res, next) => comprobarSesion(req, next, { permitirClaveTemporal: false }).catch(next)
// Solo para ver la propia sesión, cambiar la contraseña y salir
export const autenticarConClaveTemporal = (req, _res, next) => comprobarSesion(req, next, { permitirClaveTemporal: true }).catch(next)

// Exige que el usuario autenticado tenga uno de los roles indicados
export function permitirRoles(...roles) {
  return (req, _res, next) => {
    if (!req.usuario) return next(new AppError(401, 'Debes iniciar sesión.'))
    if (!roles.includes(req.usuario.rol)) return next(new AppError(403, 'No tienes permiso para esta acción.'))
    next()
  }
}
