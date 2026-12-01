import { env } from '../config/env.js'
import * as sesionModel from '../models/sesionModel.js'
import { firmarSesion } from './token.js'

// Registra la sesión en la base y entrega su token
export async function abrirSesion(usuario) {
  return firmarSesion(usuario, await sesionModel.crear(usuario.id, env.sesionMinutos))
}
