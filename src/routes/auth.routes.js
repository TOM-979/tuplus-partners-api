import { Router } from 'express'
import * as auth from '../controllers/authController.js'
import { asyncHandler } from '../utils/asyncHandler.js'
import { autenticarConClaveTemporal } from '../middlewares/autenticar.js'
import { limitarLogin, limitarLoginPorCorreo, limitarCodigoPorCuenta, limitarCambioContrasena, limitarRecuperacion, limitarRecuperacionPorCorreo, limitarRestablecer } from '../middlewares/limitarIntentos.js'

const router = Router()
router.post('/login', limitarLogin, limitarLoginPorCorreo, asyncHandler(auth.login))
router.post('/codigo', limitarLogin, limitarCodigoPorCuenta, asyncHandler(auth.codigo))
router.post('/recuperar', limitarRecuperacion, limitarRecuperacionPorCorreo, asyncHandler(auth.recuperar))
router.post('/restablecer', limitarRestablecer, asyncHandler(auth.restablecer))
router.post('/salir', autenticarConClaveTemporal, asyncHandler(auth.salir))
router.get('/yo', autenticarConClaveTemporal, asyncHandler(auth.yo))
router.patch('/contrasena', autenticarConClaveTemporal, limitarCambioContrasena, asyncHandler(auth.cambiarContrasena))
export default router
