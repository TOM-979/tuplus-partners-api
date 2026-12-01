import { pool } from '../config/db.js'

export const HORAS_DE_VIGENCIA = 72

export async function marcar(conexion, usuarioId) {
  await conexion.query(
    `INSERT INTO claves_temporales (usuario_id, vence_en) VALUES (?, LOCALTIMESTAMP(0) + make_interval(hours => ?::int))
     ON CONFLICT (usuario_id) DO UPDATE SET vence_en = EXCLUDED.vence_en`,
    [usuarioId, HORAS_DE_VIGENCIA])
}

export async function vencida(usuarioId) {
  const [[f]] = await pool.query('SELECT 1 AS si FROM claves_temporales WHERE usuario_id = ? AND vence_en <= LOCALTIMESTAMP(0)', [usuarioId])
  return !!f
}

export async function quitar(usuarioId, conexion = pool) {
  await conexion.query('DELETE FROM claves_temporales WHERE usuario_id = ?', [usuarioId])
}
