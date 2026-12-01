import nodemailer from 'nodemailer'
import { env } from '../config/env.js'
import { AppError } from './AppError.js'

export const crearTransporte = (opciones) => nodemailer.createTransport(opciones)

export const entregar = (transporte, desde, { para, asunto, texto }) =>
  transporte.sendMail({ from: desde, to: para, subject: asunto, text: texto })

let smtp = null
function transporteSmtp() {
  const { host, port, user, pass } = env.smtp
  if (!user || !pass) return null
  smtp ||= crearTransporte({
    host, port, auth: { user, pass },
    secure: port === 465,
    requireTLS: true, // nunca envía la clave ni el mensaje sin cifrar
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  })
  return smtp
}

// Envío por la interfaz web de Brevo: funciona donde el alojamiento bloquea los puertos de correo (SMTP)
async function entregarPorBrevo({ apiKey, desde }, { para, asunto, texto }) {
  if (!desde) throw new Error('falta CORREO_REMITENTE.')
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ sender: { name: 'TUPLUS Partners', email: desde }, to: [{ email: para }], subject: asunto, textContent: texto }),
    signal: AbortSignal.timeout(10000),
  })
  if (!r.ok) throw new Error(`Brevo respondió ${r.status}: ${(await r.text()).slice(0, 200)}`)
}

function falloDeEnvio() {
  const error = new AppError(503, 'No se pudo enviar el correo. Inténtalo de nuevo en unos minutos o avisa a quien administra el portal.')
  error.publico = true // este mensaje sí se muestra en producción
  return error
}

// En desarrollo el mensaje se imprime en la consola para probar el flujo sin servidor de correo.
// En producción se envía por Brevo o por SMTP; si no se puede, falla: nunca finge que el correo salió.
export async function enviarCorreo(mensaje) {
  if (!env.esProduccion) {
    console.log(`\n----- CORREO (modo desarrollo, no se envía de verdad) -----`)
    console.log(`Para: ${mensaje.para}\nAsunto: ${mensaje.asunto}\n\n${mensaje.texto}`)
    console.log(`-------------------------------------------------------------\n`)
    return
  }
  try {
    if (env.brevo.apiKey) {
      await entregarPorBrevo(env.brevo, mensaje)
      return
    }
    const transporte = transporteSmtp()
    if (!transporte) throw new Error('falta configurar BREVO_API_KEY, o SMTP_USER y SMTP_PASS.')
    await entregar(transporte, env.smtp.desde, mensaje)
  } catch (e) {
    console.error('Correo no enviado:', e.message)
    throw falloDeEnvio()
  }
}
