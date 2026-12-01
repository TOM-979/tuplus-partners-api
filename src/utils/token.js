import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import { env } from '../config/env.js'

// Huella de la contraseña vigente: al cambiarla, los tokens anteriores dejan de servir.
// Se calcula con la clave del servidor, así que el token no revela nada de la contraseña.
export function huellaSesion(contrasenaHash) {
  return crypto.createHmac('sha256', env.jwtSecret).update(`sesion:${contrasenaHash}`).digest('base64url').slice(0, 22)
}

// Token de sesión (JWT): quién es, su rol y si ya pasó la doble verificación
export function firmarSesion(usuario, sesionId) {
  if (!sesionId) throw new Error('Falta la sesión registrada para firmar el token.')
  if (!usuario.contrasena_hash) throw new Error('Falta la huella de la cuenta para firmar la sesión.')
  return jwt.sign(
    { usuarioId: usuario.id, rol: usuario.rol, h: huellaSesion(usuario.contrasena_hash), sid: sesionId },
    env.jwtSecret,
    { expiresIn: `${env.sesionMinutos}m` },
  )
}

export function verificarSesion(token) {
  return jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] })
}

// Código numérico de un solo uso (doble verificación). No usar para contraseñas.
export function generarCodigo(digitos = 6) {
  const max = 10 ** digitos
  const valor = String(crypto.randomInt(0, max)).padStart(digitos, '0')
  return valor
}

// Contraseña temporal legible, para la cuenta que se crea al activar un Partner
export function generarClaveTemporal() {
  return crypto.randomBytes(9).toString('base64').replace(/[+/=]/g, '').slice(0, 10) + 'A1'
}
