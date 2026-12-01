import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { env } from '../../src/config/env.js'
import { conectar } from './conexion.js'

// Aplica en orden los archivos de database/migrations que aún no se aplicaron.
// Uso: npm run db:crear   ·   --reiniciar borra el esquema primero (nunca en producción)
const carpeta = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations')
const reiniciar = process.argv.includes('--reiniciar')

async function main() {
  if (reiniciar && env.esProduccion) throw new Error('No se puede reiniciar la base en producción.')
  // En producción la base ya existe (la crea el proveedor); en desarrollo se crea si falta
  if (!env.esProduccion && !env.db.url) {
    const servidor = await conectar({ base: 'postgres' })
    const [existe] = await servidor.query('SELECT 1 FROM pg_database WHERE datname = ?', [env.db.name])
    if (!existe.length) await servidor.query(`CREATE DATABASE "${env.db.name}"`)
    await servidor.end()
  }

  const db = await conectar()
  if (reiniciar) {
    await db.query(`DROP SCHEMA IF EXISTS "${env.db.schema}" CASCADE`)
    console.log(`Esquema ${env.db.schema} borrado.`)
  }
  await db.query(`CREATE SCHEMA IF NOT EXISTS "${env.db.schema}"`)
  await db.query(`CREATE TABLE IF NOT EXISTS migraciones (
    nombre VARCHAR(120) NOT NULL PRIMARY KEY,
    aplicada_en TIMESTAMP(0) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`)
  const [hechas] = await db.query('SELECT nombre FROM migraciones')
  const aplicadas = new Set(hechas.map((m) => m.nombre))
  const archivos = (await readdir(carpeta)).filter((f) => f.endsWith('.sql')).sort()

  let nuevas = 0
  for (const archivo of archivos) {
    if (aplicadas.has(archivo)) continue
    await db.beginTransaction()
    await db.query(await readFile(path.join(carpeta, archivo), 'utf8'))
    await db.query('INSERT INTO migraciones (nombre) VALUES (?) ON CONFLICT DO NOTHING', [archivo])
    await db.commit()
    console.log(`  aplicada ${archivo}`)
    nuevas++
  }
  console.log(nuevas ? `Listo: ${nuevas} migraciones aplicadas en ${env.db.name}.` : 'La base ya estaba al día.')
  await db.end()
}

main().catch((e) => {
  console.error(`Error al migrar: ${e.message}`)
  process.exit(1)
})
