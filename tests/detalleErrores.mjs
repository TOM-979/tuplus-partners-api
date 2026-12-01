import assert from 'node:assert/strict'

// El detalle campo por campo de una postulación rechazada solo se entrega a los sitios propios.
Object.assign(process.env, { NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@localhost:5432/x', JWT_SECRET: 'x'.repeat(40), CORS_ORIGINS: 'https://tuplus.example', DB_SCHEMA: 'partners', BREVO_API_KEY: 'x', CORREO_REMITENTE: 'a@tuplus.example' })
const { validarPostulacion } = await import('../src/middlewares/validarPostulacion.js')
const rechazo = (origin) => {
  let error
  validarPostulacion({ body: {}, headers: origin ? { origin } : {} }, {}, (e) => { error = e })
  return error
}
const propio = rechazo('https://tuplus.example')
assert.equal(propio.status, 400)
assert.ok(propio.detalles.telefono && propio.detalles.terminos)
for (const ajeno of [rechazo('https://otro.example'), rechazo()]) {
  assert.equal(ajeno.status, 400)
  assert.equal(ajeno.message, 'Revisa los campos marcados.')
  assert.equal(ajeno.detalles, undefined)
}
console.log('OK: el detalle de validación solo llega a los sitios propios.')
process.exit(0)
