import { pool } from '../config/db.js'

export async function crear({ usuarioId, codigoHash, minutosValidez }) {
  const [r] = await pool.query(
    `INSERT INTO codigos_verificacion (usuario_id, codigo_hash, expira_en)
     VALUES (?, ?, LOCALTIMESTAMP(0) + make_interval(mins => ?::int))`,
    [usuarioId, codigoHash, minutosValidez],
  )
  return r.insertId
}

// El código vigente más reciente de ese usuario (no usado, no vencido)
export async function buscarVigente(usuarioId) {
  const [filas] = await pool.query(
    `SELECT id, codigo_hash, intentos FROM codigos_verificacion
     WHERE usuario_id = ? AND usado = FALSE AND expira_en > LOCALTIMESTAMP(0)
     ORDER BY id DESC LIMIT 1`,
    [usuarioId],
  )
  return filas[0] || null
}

// Descuenta un intento solo si quedan; devuelve false si ya no se puede probar
export async function reservarIntento(id, maximo) {
  const [r] = await pool.query('UPDATE codigos_verificacion SET intentos = intentos + 1 WHERE id = ? AND usado = FALSE AND intentos < ?', [id, maximo])
  return r.affectedRows === 1
}

// Devuelve false si otra solicitud ya lo había usado
export async function marcarUsado(id) {
  const [r] = await pool.query('UPDATE codigos_verificacion SET usado = TRUE WHERE id = ? AND usado = FALSE', [id])
  return r.affectedRows === 1
}
