import pg from 'pg'
import { envolver, opciones } from '../../src/config/pg.js'

// Conexión para scripts. "base" permite conectar a otra base (solo en desarrollo, para crearla).
export async function conectar({ base } = {}) {
  const cliente = new pg.Client(opciones(base))
  await cliente.connect()
  return { ...envolver(cliente), end: () => cliente.end() }
}
