import rateLimit from 'express-rate-limit'

// Frena fuerza bruta y password spraying: solo cuentan los intentos fallidos (respuesta >= 400).
const base = {
  windowMs: 10 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
}

// Por IP: máx. 10 intentos fallidos cada 10 minutos desde la misma red
export const limitarLogin = rateLimit({
  ...base,
  message: { error: 'Demasiados intentos de inicio de sesión desde esta red. Espera unos minutos e intenta de nuevo.' },
})

// Por cuenta: el mismo correo (o el mismo usuarioId en el paso del código) no puede probarse sin freno desde varias IP
const porCuenta = (campo) => rateLimit({
  ...base,
  // El identificador se compara como número: "5", "05" y "5.0" son la misma cuenta
  keyGenerator: (req) => `${campo}:${campo === 'usuarioId' ? Number(req.body[campo]) : String(req.body[campo]).trim().toLowerCase().slice(0, 160)}`,
  skip: (req) => !req.body?.[campo], // sin dato, ya lo frena el límite por IP
  message: { error: 'Demasiados intentos con esta cuenta. Espera unos minutos e intenta de nuevo.' },
})
export const limitarLoginPorCorreo = porCuenta('correo')
export const limitarCodigoPorCuenta = porCuenta('usuarioId')

// Quien tenga una sesión abierta tampoco puede adivinar la contraseña actual sin freno
export const limitarCambioContrasena = rateLimit({
  ...base,
  keyGenerator: (req) => `clave:${req.usuario.id}`,
  message: { error: 'Demasiados intentos de cambiar la contraseña. Espera unos minutos.' },
})

// Recuperación de contraseña: cuentan todas las solicitudes, para no llenar de correos a nadie
const solicitudes = { windowMs: 60 * 60 * 1000, standardHeaders: true, legacyHeaders: false, message: { error: 'Ya pediste varios enlaces. Revisa tu correo o inténtalo de nuevo en una hora.' } }
export const limitarRecuperacion = rateLimit({ ...solicitudes, max: 10 })
export const limitarRecuperacionPorCorreo = rateLimit({
  ...solicitudes,
  max: 3,
  keyGenerator: (req) => `recuperar:${String(req.body?.correo ?? '').trim().toLowerCase().slice(0, 160)}`,
  skip: (req) => !req.body?.correo,
})
export const limitarRestablecer = rateLimit({
  ...base,
  message: { error: 'Demasiados intentos. Espera unos minutos.' },
})

// Postulación pública: cuenta todos los envíos, para frenar el llenado automático
export const limitarPostulacion = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Recibimos varios envíos desde esta red. Inténtalo de nuevo en una hora.' },
})

// Clave de integración con el AdminPanel
export const limitarClaveIntegracion = rateLimit({
  ...base,
  message: { error: 'Demasiados intentos con una clave inválida. Espera unos minutos.' },
})

// Verificación pública de certificados: evita que se use para adivinar códigos
export const limitarVerificacion = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Demasiadas consultas. Espera unos minutos e intenta de nuevo.' },
})
