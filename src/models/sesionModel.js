import { randomUUID } from 'node:crypto'
import { pool } from '../config/db.js'

export async function crear(usuarioId, vigenciaMinutos) {
  const id = randomUUID()
  await pool.query('DELETE FROM sesiones WHERE usuario_id = ? AND creada_en < LOCALTIMESTAMP(0) - make_interval(mins => ?::int)', [usuarioId, vigenciaMinutos])
  await pool.query('INSERT INTO sesiones (id, usuario_id, ultima_actividad, creada_en) VALUES (?, ?, LOCALTIMESTAMP(0), LOCALTIMESTAMP(0))', [id, usuarioId])
  return id
}

// Registra actividad si la sesión existe y no pasó el plazo sin uso. false: ya no sirve.
export async function usar(id, usuarioId, maximoSinActividad) {
  const [[s]] = await pool.query(
    `SELECT EXTRACT(EPOCH FROM (LOCALTIMESTAMP(0) - ultima_actividad))::int AS segundos FROM sesiones WHERE id = ? AND usuario_id = ?`,
    [id, usuarioId])
  if (!s) return false
  if (s.segundos >= maximoSinActividad * 60) {
    await eliminar(id)
    return false
  }
  // Como mucho una escritura por minuto
  if (s.segundos >= 60) await pool.query('UPDATE sesiones SET ultima_actividad = LOCALTIMESTAMP(0) WHERE id = ?', [id])
  return true
}

export async function eliminar(id) {
  await pool.query('DELETE FROM sesiones WHERE id = ?', [id])
}

export async function eliminarDeUsuario(usuarioId, conexion = pool) {
  await conexion.query('DELETE FROM sesiones WHERE usuario_id = ?', [usuarioId])
}
