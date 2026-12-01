import pg from 'pg'
import { consultar, envolver, opciones } from './pg.js'

// Grupo de conexiones compartido por toda la API
const grupo = new pg.Pool({ ...opciones(), max: 10 })
// Si el servidor corta una conexión inactiva, se descarta sin tumbar la API
grupo.on('error', (e) => console.error(`Conexión con la base interrumpida: ${e.message}`))

export const pool = {
  query: (sql, parametros) => consultar(grupo, sql, parametros),
  end: () => grupo.end(),
}

// Ejecuta varias consultas como una sola: si una falla, se deshacen todas
export async function enTransaccion(trabajo) {
  const cliente = await grupo.connect()
  const conexion = envolver(cliente)
  try {
    await conexion.beginTransaction()
    const resultado = await trabajo(conexion)
    await conexion.commit()
    return resultado
  } catch (error) {
    await conexion.rollback()
    throw error
  } finally {
    cliente.release()
  }
}
