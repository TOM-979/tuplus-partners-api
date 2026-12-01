import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { conectar } from './conexion.js'

// Carga los catálogos iniciales (niveles y territorios). Se puede ejecutar varias veces.
const carpeta = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'seeds')

async function main() {
  const db = await conectar()
  for (const archivo of (await readdir(carpeta)).filter((f) => f.endsWith('.sql')).sort()) {
    await db.query(await readFile(path.join(carpeta, archivo), 'utf8'))
    console.log(`  cargada ${archivo}`)
  }
  // Opcional: convocatorias que deben aparecer abiertas en la web (nombres separados por coma)
  const abiertos = (process.env.TERRITORIOS_ABIERTOS || '').split(',').map((n) => n.trim()).filter(Boolean)
  if (abiertos.length) {
    await db.query("UPDATE territorios SET estado = 'abierta' WHERE nombre IN (?) AND estado = 'proximamente'", [abiertos])
  }
  console.log('Catálogos cargados.')
  await db.end()
}

main().catch((e) => {
  console.error(`Error al cargar datos iniciales: ${e.message}`)
  process.exit(1)
})
