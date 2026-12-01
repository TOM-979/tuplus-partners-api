# tuplus-partners-api

API (interfaz de programación) del **Portal TUPLUS Partners**. Va en un repositorio aparte del frontend (`tuplus-partners-portal`) y usa Node.js, Express y PostgreSQL.

**Estado: completa y funcional.** Login con doble verificación, permisos por rol, postulaciones, activación de Partners, niveles L0–L6, CRM y Academia están implementados y probados contra una base PostgreSQL real. Lo único que falta es lo que solo se puede hacer desde fuera de este repositorio: conectarla con la web (Astro) y con el AdminPanel — ver la sección **"Cómo conectarla con la web y el AdminPanel"** al final.

## Requisitos

- Node.js 20 o superior
- PostgreSQL 16 o superior (se puede levantar con `docker compose up -d`)

## Cómo levantarla

```bash
npm install
cp .env.example .env      # completa los datos de tu PostgreSQL y cambia JWT_SECRET
npm run db:crear           # crea la base, el esquema y aplica las migraciones (sin borrar datos)
npm run db:semilla         # carga los niveles L0–L6 y los territorios de TUPLUS
npm run admin:crear -- correo@tuplus.pe "ClaveSegura123"   # crea la cuenta real de Dirección
npm run dev                # http://localhost:4000/api
```

Para crear el usuario de desarrollo (una sola vez, como administrador de PostgreSQL):

```sql
CREATE ROLE tuplus_dev LOGIN CREATEDB PASSWORD 'cambia_esta_clave';
```

Todas las tablas viven en el esquema `partners` (variable `DB_SCHEMA`), así la base se puede compartir con otro sistema sin mezclar tablas.

**No hay datos de demostración.** La base solo trae lo estructural (niveles y territorios) y la cuenta de Dirección que tú crees. Los cursos, evaluaciones, Partners, empresas, oportunidades y comisiones los crean personas reales desde el portal o el AdminPanel.

`admin:crear` recibe el correo y la contraseña como argumentos o con las variables `ADMIN_CORREO` y `ADMIN_CONTRASENA` (mínimo 12 caracteres con mayúsculas, minúsculas y números). Si la cuenta ya existe, actualiza su contraseña. Dirección pide código de 2.º paso al iniciar sesión.

## Desplegar a producción (migraciones)

Cada vez que se publique una versión con migraciones nuevas, **antes** de usarla corre contra la base de producción:

```bash
# Con las variables de producción (`DATABASE_URL` o las `DB_*`) en el entorno o en un .env apuntando a producción
NODE_ENV=production npm run db:desplegar
```

`db:desplegar` aplica solo las migraciones pendientes (nunca borra datos), carga los catálogos y luego `db:verificar` comprueba, solo con lectura, que existan todas las tablas, `oportunidades.moneda`, `oportunidades.proximo_paso` y los niveles y territorios. Si falta algo, termina con error.

### Render

| Campo | Valor |
|---|---|
| Build Command | `npm ci` |
| Start Command | `npm run db:desplegar && npm start` |
| Health Check Path | `/api/salud` |

Variables: `NODE_ENV=production`, `DATABASE_URL` (la URL interna de la base de Render), `JWT_SECRET` (32+ caracteres), `TRUST_PROXY=1` y `CORS_ORIGINS` con los dominios de la web y del portal, separados por coma y sin barra final. Para que la web muestre convocatorias en una base nueva, agrega `TERRITORIOS_ABIERTOS=Barranca,Lima Metropolitana` (solo abre los que sigan en "proximamente").

`TRUST_PROXY` en Render: delante de la API hay más de un proxy (intermediario), así que con `1` el límite por IP (dirección de red) no distingue bien a los visitantes. Para comprobar un valor, haz varias peticiones seguidas desde el mismo navegador a `/api/certificados/verificar/prueba`: la cabecera `RateLimit-Remaining` debe bajar de uno en uno, también si envías cabeceras `X-Forwarded-For` inventadas y distintas. Si salta, el número es bajo; si con cabeceras inventadas se reinicia, es alto.

Para los correos hay dos opciones:

- **Brevo** (por HTTPS): `BREVO_API_KEY` y `CORREO_REMITENTE` (un remitente confirmado en Brevo). Funciona en el plan gratuito de Render.
- **SMTP** (protocolo de envío de correo): `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` y `SMTP_FROM`. Los servicios web gratuitos de Render bloquean los puertos 25, 465 y 587, así que requiere una instancia de pago.

Sin ninguna de las dos la API arranca con un aviso, pero Dirección no puede entrar (no llega su código) y no se pueden activar Partners.

Para ver un error 500: Render → servicio → **Logs**. En producción el navegador solo recibe un mensaje genérico; el error real aparece únicamente en esos logs.

### Limpiar datos de demostración

Si la base de producción quedó con los datos que sembraba el antiguo `sembrarDemo.js`, usa `npm run db:limpiar-demo`. Solo toca filas identificadas exactamente como demo: la cuenta `partner@tuplus.pe` con su partner P-001 "Carlos Vega" y todo lo suyo; las oportunidades "Botica Nova Salud", "Ferretería El Tornillo" y "Estudio Legal Ríos & Asociados"; las postulaciones de `lucia.fernandez@`, `jorge.salazar@` y `mariana.castro@example.com`; y los cursos "Bienvenida a la Red TUPLUS" y "Diagnóstico B2B con la metodología TUPLUS" con sus lecciones, evaluaciones y progreso. **Nunca** toca `direccion@tuplus.pe`, niveles, territorios ni otras postulaciones o datos.

Pasos (en una terminal con las variables de producción):

1. Haz un respaldo de la base antes de borrar (`pg_dump --schema=partners`).
2. Simulación (no cambia nada, lista lo que borraría con conteos):
   ```
   npm run db:limpiar-demo
   ```
3. Revisa la lista. Los `AVISO` son filas parecidas que se omiten a propósito; un `BLOQUEO` significa que P-001 tiene datos que no son de demostración (por ejemplo una oportunidad real): en ese caso P-001 y su cuenta **no se borran**, y se borra solo el resto de lo listado.
4. Si todo es correcto, borra de verdad (una sola transacción: si algo falla, no se borra nada):
   ```
   npm run db:limpiar-demo -- --confirmar
   ```
5. Verifica repitiendo el paso 2: debe decir "No hay datos de demostración que limpiar". El script deja un registro en `auditoria_etapas` (entidad `limpieza_demo`).

Es idempotente (se puede repetir sin efecto) y se niega a correr si `NODE_ENV` no es `production`; en local hay que agregar `--forzar-local`.

Primera vez en una base vacía: además `npm run admin:crear -- correo clave`. Nunca uses `db:reiniciar` en producción (está bloqueado).

## Variables de .env

| Variable | Obligatoria | Qué es |
|---|---|---|
| `PORT` | no | Puerto de la API (4000) |
| `NODE_ENV` | no | `development` o `production` |
| `DATABASE_URL` | una de las dos | Conexión a PostgreSQL en una sola URL |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | una de las dos | Conexión a PostgreSQL por partes |
| `DB_SCHEMA` | no | Esquema donde viven las tablas (por defecto `partners`; no admite `public`) |
| `TERRITORIOS_ABIERTOS` | no | Territorios a abrir al cargar catálogos, separados por coma |
| `JWT_SECRET` | sí | Clave de los tokens. En producción debe tener **al menos 32 caracteres** o la API no arranca |
| `DB_SSL` | no | `true` para conectar cifrado a la base (al conectar desde fuera de la red del proveedor) |
| `CORS_ORIGINS` | en producción | Orígenes del navegador permitidos, separados por coma. En desarrollo, si falta, usa `http://localhost:5173,http://127.0.0.1:5173`. En producción, si falta, la API no arranca. Producción: `https://partners.tuplus.pe,<URL de Vercel del portal>` |
| `TRUST_PROXY` | no | Cantidad de proxys delante de la API (1 en Vercel o Nginx; en Render hay que comprobarlo, ver Despliegue) para que el límite de intentos vea la IP real |
| `SESION_MINUTOS` / `INACTIVIDAD_MINUTOS` | no | Duración de la sesión (480) y cierre por inactividad (30) |
| `REQUIERE_2FA_ROLES` | no | Roles con código por correo (`direccion`) |
| `SMTP_HOST` / `SMTP_PORT` | no | Servidor de correo (`smtp.gmail.com` y 465) |
| `SMTP_USER` / `SMTP_PASS` | en producción sin Brevo | Cuenta de envío. Con Gmail se usa una contraseña de aplicación |
| `BREVO_API_KEY` | no | Si está, los correos salen por Brevo en lugar de SMTP |
| `CORREO_REMITENTE` | con Brevo | Correo remitente confirmado en Brevo; si falta, se usa `SMTP_FROM` |
| `SMTP_FROM` | no | Remitente; si falta, se usa `SMTP_USER` |
| `PORTAL_URL` | recomendada | Dirección del portal para el enlace de recuperación; si falta, se usa el primer `CORS_ORIGINS` |

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | Inicia la API y la reinicia al guardar cambios |
| `npm start` | Inicia la API (para el servidor) |
| `npm run db:crear` | Aplica las migraciones pendientes. Se puede ejecutar varias veces |
| `npm run db:semilla` | Carga o actualiza los catálogos iniciales (niveles, territorios) |
| `npm run db:reiniciar` | Borra el esquema, lo crea de nuevo y carga niveles y territorios. Bloqueado en producción |
| `npm run db:verificar` | Solo lectura: revisa que la base tenga tablas, columnas y catálogos necesarios |
| `npm run db:limpiar-demo` | Simulación de la limpieza de datos demo; con `--confirmar` borra (ver "Limpiar datos de demostración") |
| `npm run db:desplegar` | Migraciones pendientes, catálogos y verificación (para producción) |
| `npm run admin:crear -- <correo> <clave>` | Crea la cuenta de Dirección (o cambia su clave) |
| `npm test` | Pruebas de integración sobre una base aparte (`<DB_NAME>_test`); no toca la base del portal |

## Estructura

```
src/
├── config/        variables de entorno (env.js) y conexión a PostgreSQL (db.js, pg.js)
├── routes/        qué dirección atiende cada controlador
├── controllers/   reciben la solicitud y devuelven la respuesta
├── services/      reglas de negocio (login, permisos, activación, CRM, Academia...)
├── models/        consultas SQL, una por tabla
├── middlewares/   autenticación, permisos por rol, límite de intentos, validación, errores
├── utils/         errores, tokens (JWT y código de 2.º paso), correo, códigos (POST-0001, P-001, OP-0001)
├── app.js         configuración de Express
└── server.js      arranque y cierre ordenado
database/
├── migrations/    un archivo .sql por tabla, en orden
├── seeds/         niveles L0–L6 y territorios iniciales
└── scripts/       migrar.js, sembrar.js y crearAdmin.js
tests/             pruebas de integración (npm test)
docs/
└── diagrama-tablas.png   diagrama de las tablas (fuente: diagrama-tablas.mmd)
```

Cada capa solo llama a la de abajo: **ruta → controlador → servicio → modelo**.

## Tablas

| Tabla | Para qué |
|---|---|
| `niveles` | Rangos L0 a L5 y la función de Líder Regional (L6) |
| `territorios` | Zonas y estado de su convocatoria (próximamente, abierta, revisión, cerrada, activa) |
| `usuarios` | Cuentas del Portal: correo, contraseña cifrada, rol y bloqueo por intentos |
| `codigos_verificacion` | Códigos de un solo uso para la doble verificación (Dirección) |
| `postulaciones` | Postulaciones a la Red. Sin documento de identidad ni datos bancarios |
| `partners` | Partners activados, con código, nivel, territorio y función de Líder Regional |
| `oportunidades` | CRM B2B, desde el primer contacto hasta la posventa |
| `cursos` / `lecciones` / `progreso_academia` | Contenido de la Academia y el avance de cada Partner |
| `evaluaciones_curso` / `intentos_evaluacion` / `certificados` | Evaluación de cada curso, intentos de los Partners y constancias emitidas |
| `empresas_crm` / `contactos_crm` / `seguimientos_crm` | Cartera de empresas, contactos y tareas de seguimiento |
| `comisiones_manual` / `auditoria_etapas` | Comisiones aprobadas manualmente por Dirección y su registro de auditoría |
| `historial_cambios` | Quién cambió qué, cuándo y por qué. La API solo inserta y lee |
| `migraciones` | Control interno de las migraciones aplicadas |

El diagrama está en `docs/diagrama-tablas.png` (no incluye las tablas de esta entrega; sigue sirviendo para las 7 originales).

## Rutas disponibles

Todas cuelgan de `/api`. Las que llevan 🔒 exigen `Authorization: Bearer <token>`; las que además dicen un rol, solo las puede usar ese rol.

### Públicas (para la web corporativa y el formulario de postulación)

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/salud` | `{ ok: true }` si la API y la base responden; si no, 503 |
| GET | `/certificados/verificar/:codigo` | `{ valido, nombre, titulo, emitido_en }` (solo `{ valido: false }` si no existe) |
| GET | `/niveles` | Lista los niveles L0–L6 |
| GET | `/territorios` | Lista los territorios y el estado de su convocatoria |
| POST | `/postulaciones` | Registra una postulación |

### Acceso (`/auth`)

| Método | Ruta | Qué hace |
|---|---|---|
| POST | `/auth/login` | Correo + contraseña. Si el rol necesita doble verificación, responde `{ requiereCodigo: true, usuarioId }` en vez del token |
| POST | `/auth/codigo` | Confirma el código de 6 dígitos del 2.º paso y entrega el token |
| GET | `/auth/yo` 🔒 | Datos de la sesión actual (correo, rol, su Partner si tiene) |
| PATCH | `/auth/contrasena` 🔒 | Cambia la propia contraseña (`{ actual, nueva }`; nueva de 10 a 72 caracteres con letra y número). Cierra las demás sesiones y responde con un `token` nuevo |
| POST | `/auth/salir` 🔒 | Cierra la sesión actual en el servidor |
| POST | `/auth/recuperar` | `{ correo }`. Envía un enlace de un solo uso (30 minutos). Responde igual exista o no la cuenta |
| POST | `/auth/restablecer` | `{ codigo, nueva }`. Cambia la contraseña con el código del enlace y cierra las sesiones |

El token (JWT) dura `SESION_MINUTOS` (480 por defecto) y se manda en cada solicitud como `Authorization: Bearer <token>`. Cada sesión se registra en la base: la API la cierra tras `INACTIVIDAD_MINUTOS` (más 5 de margen) sin solicitudes. Con una contraseña temporal solo se permiten `/auth/yo`, `/auth/contrasena` y `/auth/salir`; vence a las 72 horas.

### Mi perfil (`/perfil`) 🔒 cualquier rol

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/perfil` | Mi rango actual y el siguiente nivel |
| GET | `/perfil/historial` | Mis cambios de nivel / activación |

### CRM (`/crm`) 🔒

| Método | Ruta | Rol | Qué hace |
|---|---|---|---|
| GET | `/crm` | cualquiera | Lista oportunidades según el alcance: Partner ve solo las suyas; Líder Regional, las de su territorio; Dirección, todas |
| GET | `/crm/:id` | cualquiera (con el mismo alcance) | Una oportunidad |
| POST | `/crm` | `partner` | Crea una oportunidad en su propia cartera |
| PATCH | `/crm/:id` | cualquiera (con el mismo alcance) | Actualiza datos o mueve de etapa (`contacto → diagnostico → propuesta → negociacion → cierre → posventa`) |

### Academia (`/academia`) 🔒 `partner` / `lider_regional`

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/academia/cursos` | Cursos habilitados hasta el nivel actual del Partner, con su avance |
| GET | `/academia/cursos/:id` | Lecciones del curso (403 si el nivel no lo habilita) |
| POST | `/academia/lecciones/:id/completar` | Marca una lección como completada |

### Etapas 2, 3 y 4 (`/etapas`) 🔒

Las respuestas llevan `{ dato: ... }`. Las listas vacías devuelven `[]`.

| Método | Ruta | Rol | Qué hace |
|---|---|---|---|
| GET | `/etapas/cursos` | Partner / Dirección | Cursos con `total_lecciones`, `lecciones_completadas`, `tiene_evaluacion` (Partner: publicados y hasta su nivel) |
| GET | `/etapas/cursos/:id` | idem | Curso + `lecciones` + `intentos` + `evaluacion` (sin respuestas correctas) |
| POST | `/etapas/cursos` | solo Dirección | Crea un curso en borrador con lecciones y preguntas → `{ id }` |
| PATCH | `/etapas/cursos/:id` | solo Dirección | `{ publicado: boolean }` |
| POST | `/etapas/lecciones/:id/completar` | Partner | Marca la lección como completada |
| POST | `/etapas/cursos/:id/evaluar` | Partner | `{ respuestas: [índices] }` → `{ nota, aprobado, minimo }`. Máx. 5 intentos por hora; si aprueba, emite el certificado |
| GET | `/etapas/certificados` | según alcance | Certificados emitidos |
| GET | `/etapas/empresas` | según alcance | Empresas con sus `contactos` |
| POST | `/etapas/empresas` | Partner | `{ nombre, sector, ciudad }` |
| POST | `/etapas/empresas/:id/contactos` | Partner dueño | `{ nombre, cargo, correo, telefono }` |
| GET / POST | `/etapas/oportunidades/:id/seguimientos` | según alcance | Lista o crea seguimientos |
| PATCH | `/etapas/seguimientos/:id/completar` | según alcance | Cierra un seguimiento |
| GET | `/etapas/gestion` | Dirección, Líder Regional | `{ oportunidades, partners, comisiones, pendientes }` |
| POST | `/etapas/comisiones` | solo Dirección | `{ oportunidadId, monto, sustento }` (oportunidad en cierre o posventa) |
| PATCH | `/etapas/comisiones/:id` | solo Dirección | `{ estado, referencia }`: pendiente → aprobada/rechazada → pagada |

Los errores siempre son `{ error: "mensaje en español", detalles? }`.

### Dirección (`/direccion`) 🔒 `direccion` / `lider_regional` (lo marcado "solo Dirección" es exclusivo)

| Método | Ruta | Rol | Qué hace |
|---|---|---|---|
| GET | `/direccion/postulaciones` | ambos | Lista postulaciones (Líder Regional, solo su territorio) |
| PATCH | `/direccion/postulaciones/:id` | ambos | Cambia a `preseleccionado`, `aclaracion` o `no_seleccionado`, con `motivo` |
| POST | `/direccion/postulaciones/:id/activar` | ambos | Aprueba y crea el Partner (código `P-00X`), su cuenta con clave temporal, y le envía el correo de bienvenida |
| GET | `/direccion/partners` | ambos | Lista Partners |
| PATCH | `/direccion/partners/:id/nivel` | **solo Dirección** | Cambia el rango (`{ nivel: "L3", motivo }`) o asigna la función `L6` (Líder Regional) |
| DELETE | `/direccion/partners/:id/lider-regional` | **solo Dirección** | Quita la función de Líder Regional (vuelve a su rango) |
| GET | `/direccion/territorios` | ambos | Lista territorios |
| PATCH | `/direccion/territorios/:id` | **solo Dirección** | Cambia el estado de la convocatoria |
| GET | `/direccion/historial/:entidad/:id` | ambos | Historial de una postulación, Partner o territorio |
| GET | `/direccion/resumen` | ambos | Conteos para el panel (postulaciones y Partners por estado) |
| GET | `/direccion/reportes` | ambos | Oportunidades y monto por territorio, por etapa y por mes |

Ejemplo de postulación:

```json
{
  "nombre": "Nombre Apellido",
  "correo": "usuario@dominio.com",
  "telefono": "+51 987 654 321",
  "territorioId": 1,
  "experiencia": "1_3",
  "disponibilidad": "5_10",
  "sectores": "salud, educación",
  "motivo": "Texto opcional",
  "consentimiento": { "privacidad": true, "terminos": true, "version": "Privacidad v1.0 · Términos v1.0" }
}
```

Reglas que aplica:
- Valida todo en el servidor y descarta cualquier campo que no esté en la lista, como un DNI (documento de identidad).
- Solo acepta postulaciones si la convocatoria del territorio está **abierta**.
- Si el correo ya tiene una postulación activa, no crea otra y responde igual que si fuera nueva, para no revelar qué correos existen. El intento queda en el historial como posible duplicado.
- Guarda la versión de los textos aceptados y la fecha.

## Seguridad incluida

Esto responde directamente a lo que preguntó el equipo de ciberseguridad (inyección SQL, fuerza bruta, password spraying):

- **Inyección SQL**: todas las consultas usan parámetros (`?`), nunca se concatena texto del usuario dentro de un SQL. `pg` envía los valores aparte del SQL.
- **Fuerza bruta / password spraying**: `express-rate-limit` corta a 10 intentos fallidos cada 10 minutos por IP y también por cuenta (correo en `/auth/login`, usuario en `/auth/codigo`); además, cada cuenta se bloquea 15 minutos tras 5 contraseñas incorrectas seguidas (columna `bloqueado_hasta` en `usuarios`). El inicio de sesión responde igual si el correo no existe, la clave es errada o la cuenta está bloqueada. `/postulaciones` admite 10 envíos por hora desde cada red.
- **Contraseñas**: se guardan solo como hash con `bcrypt` (nunca en texto plano); nunca se devuelven en ninguna respuesta.
- **Sesión**: token JWT firmado con `JWT_SECRET` (en producción, mínimo 32 caracteres), con expiración (`SESION_MINUTOS`). Cambiar la contraseña invalida los tokens anteriores. El cierre por inactividad (`INACTIVIDAD_MINUTOS`) lo controlan el portal y la API.
- **Doble verificación**: obligatoria para el rol `direccion` (configurable en `REQUIERE_2FA_ROLES`): un código de 6 dígitos de un solo uso, con hash propio, vence en 10 minutos y máximo 5 intentos.
- **Permisos por rol**: cada ruta protegida revisa el rol en el servidor (no basta con ocultar un botón en el frontend); además hay aislamiento de datos: un Partner solo ve su propia cartera del CRM, un Líder Regional solo su territorio.
- Claves y credenciales solo en `.env`, que no se sube. Se sube `.env.example` sin datos reales.
- Cabeceras seguras con Helmet; `x-powered-by` desactivado.
- CORS (intercambio de recursos entre orígenes) limitado a las direcciones de `CORS_ORIGINS`.
- Cuerpo de solicitud limitado a 20 KB.
- En producción, los errores internos no muestran detalles técnicos (mensaje genérico; el detalle solo queda en el log del servidor).
- El historial de cambios (`historial_cambios`) es de solo inserción: nadie, ni la propia API, puede editarlo o borrarlo — sirve como registro de auditoría ante cualquier reclamo.

**Pendiente, para cuando esto pase a producción de verdad** (no es código, es configuración/infraestructura que le corresponde a quien despliegue):
- Definir las variables de correo del servidor, de Brevo o `SMTP_*` (en desarrollo el correo solo se imprime en la consola).
- Servir la API solo por HTTPS (detrás de Nginx, Vercel, etc.) y guardar `JWT_SECRET`/contraseñas de la base en un gestor de secretos, no en un `.env` plano en el servidor.
- Revisar con el equipo de ciberseguridad si quieren además un *Web Application Firewall* (WAF) delante, y si el límite de 10 intentos/10 min les parece suficiente para su caso.

## Cómo conectarla con la web y el AdminPanel

Esto es lo que le toca hacer a quien despliegue, desde los otros dos repositorios (no se puede hacer desde aquí):

1. **Desplegar esta API** en un servidor con Node 20 y acceso a un PostgreSQL (por ejemplo, un droplet, Render, o el mismo servidor del AdminPanel). Definir ahí su propio `.env` con el `JWT_SECRET` real y `CORS_ORIGINS` con los dominios reales de la web y el Portal.
2. **Web corporativa (Astro)**: en el formulario de postulación, reemplazar lo que haya ahora por un `fetch` a `POST https://api.tuplus.pe/api/postulaciones` (y `GET /api/territorios` para el selector de zona). Es JSON normal, no requiere sesión.
3. **AdminPanel (ASP.NET Core)**: si el AdminPanel necesita leer o decidir postulaciones/Partners, lo más simple es que llame a estas mismas rutas de `/api/direccion/...` con un token de un usuario con rol `direccion` (puede generarlo iniciando sesión con `/api/auth/login` igual que el Portal, o se puede agregar una cuenta de servicio si se prefiere no depender de 2FA para llamadas servidor-a-servidor — eso sí es un cambio pequeño en este repo si lo deciden así).
4. **Un solo origen de verdad**: todos (web, Portal, AdminPanel) deberían leer y escribir contra esta misma base de datos a través de esta API, en vez de que cada sistema tenga su copia — así el historial y los permisos por rol siempre quedan completos.
5. Revisar que `CORS_ORIGINS` en el `.env` de producción incluya los dominios finales de la web y el Portal; si el AdminPanel llama desde el servidor (no desde el navegador del usuario), no necesita estar en CORS.

## Ramas

- `main`: versión estable
- `develop`: trabajo en curso
- `feature/nombre-corto`: una rama por tarea, por ejemplo `feature/inicio-sesion`
