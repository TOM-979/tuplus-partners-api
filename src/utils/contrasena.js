import { AppError } from './AppError.js'

// Reglas de una contraseña elegida por la persona. 72 bytes es el máximo que bcrypt toma en cuenta.
export function validarContrasenaNueva(nueva) {
  const invalida = (mensaje) => new AppError(400, mensaje, { campo: 'nueva' })
  if (typeof nueva !== 'string') throw invalida('Escribe tu nueva contraseña.')
  if (nueva.length < 10 || Buffer.byteLength(nueva) > 72) throw invalida('La nueva contraseña debe tener entre 10 y 72 caracteres.')
  if (!/\p{L}/u.test(nueva) || !/\d/.test(nueva)) throw invalida('La nueva contraseña debe incluir al menos una letra y un número.')
}
