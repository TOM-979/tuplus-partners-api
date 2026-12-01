import pg from 'pg'
import { env } from './env.js'

// Capa de acceso a PostgreSQL. Los modelos usan "?" como marcador y reciben
// [filas] en las consultas o [{ insertId, affectedRows }] en los cambios.
const { types } = pg
const utc = (v) => new Date(`${v.replace(' ', 'T')}Z`)
types.setTypeParser(16, (v) => (v === 't' ? 1 : 0)) // booleanos como 0/1 (contrato del portal)
types.setTypeParser(20, Number) // COUNT(*)
types.setTypeParser(1082, (v) => new Date(`${v}T00:00:00Z`)) // DATE
types.setTypeParser(1114, utc) // TIMESTAMP sin zona: siempre guardado en UTC

export function opciones(base = env.db.name) {
  const conexion = env.db.url
    ? { connectionString: env.db.url }
    : { host: env.db.host, port: env.db.port, database: base, user: env.db.user, password: env.db.password }
  return {
    ...conexion,
    ssl: env.db.ssl,
    // Las tablas viven en un esquema propio para poder compartir la base con otro sistema
    options: `-c search_path=${env.db.schema} -c timezone=UTC`,
  }
}

// Convierte "?" en $1, $2... (una lista se expande para IN (?)); respeta el texto entre comillas
export function preparar(sql, parametros) {
  const valores = []
  let i = 0
  const marcar = (v) => `$${valores.push(v)}`
  const text = sql.replace(/'(?:[^']|'')*'|\?/g, (t) => {
    if (t !== '?') return t
    if (i >= parametros.length) throw new Error('Faltan parámetros en la consulta.')
    const v = parametros[i++]
    return Array.isArray(v) ? v.map(marcar).join(', ') : marcar(v)
  })
  return { text, valores }
}

export async function consultar(cliente, sql, parametros) {
  try {
    // Los archivos .sql (varias sentencias, sin parámetros) se envían tal cual
    if (!parametros && sql.includes(';')) return responder(await cliente.query(sql))
    let { text, valores } = preparar(sql, parametros ?? [])
    const insercion = /^\s*INSERT\b/i.test(text) && !/\bRETURNING\b/i.test(text)
    if (insercion) text += ' RETURNING *'
    return responder(await cliente.query(text, valores))
  } catch (error) {
    if (error.code === '23505') error.code = 'ER_DUP_ENTRY'
    throw error
  }
}

function responder(r) {
  if (Array.isArray(r)) return [[]]
  if (r.command === 'SELECT') return [r.rows]
  return [{ insertId: r.rows?.[0]?.id, affectedRows: r.rowCount }]
}

export function envolver(cliente) {
  return {
    query: (sql, parametros) => consultar(cliente, sql, parametros),
    beginTransaction: () => cliente.query('BEGIN'),
    commit: () => cliente.query('COMMIT'),
    rollback: () => cliente.query('ROLLBACK'),
  }
}
