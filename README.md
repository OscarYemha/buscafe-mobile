# BusCafé

[![CI](https://github.com/OscarYemha/buscafe-mobile/actions/workflows/ci.yml/badge.svg)](https://github.com/OscarYemha/buscafe-mobile/actions/workflows/ci.yml)

Aplicación móvil full stack para descubrir cafeterías según la ubicación y el motivo de la visita: trabajar, estudiar, una cita, comer o tomar un buen café.

La comunidad reseña cada lugar con datos que Google no tiene (Wi-Fi, enchufes, nivel de ruido, opciones vegetarianas, veganas y sin TACC) y la app recomienda solo cuando hay opiniones suficientes.

> Proyecto personal en desarrollo. La app funciona en Android, la API está desplegada y las actualizaciones llegan por aire. Próximo paso: una versión de prueba con otras personas.

## Demo

<p align="center">
  <img src="docs/demo/buscafe-demo.gif" width="300" alt="Recorrido por BusCafé: inicio, mapa, categoría veggie, detalle y reseña">
</p>

Recorrido de 45 segundos: [ver el video completo](docs/demo/buscafe-demo.mp4).

> La app está en prueba privada. El APK se va a publicar cuando esté abierta a registros.

## Capturas

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/inicio.png" width="220" alt="Inicio"><br>Inicio</td>
    <td align="center"><img src="docs/screenshots/mapa.png" width="220" alt="Mapa"><br>Mapa</td>
    <td align="center"><img src="docs/screenshots/categoria.png" width="220" alt="Categoría"><br>Categoría: veggie</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/detalle.png" width="220" alt="Detalle"><br>Detalle</td>
    <td align="center"><img src="docs/screenshots/detalle-comunidad.png" width="220" alt="Datos de la comunidad"><br>Datos de la comunidad</td>
    <td align="center"><img src="docs/screenshots/buscar.png" width="220" alt="Buscador"><br>Buscador</td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/escribir-resena-1.png" width="220" alt="Escribir reseña: puntajes"><br>Reseña: puntajes</td>
    <td align="center"><img src="docs/screenshots/escribir-resena-2.png" width="220" alt="Escribir reseña: datos de la comunidad"><br>Reseña: datos para la comunidad</td>
    <td align="center"><img src="docs/screenshots/cuenta.png" width="220" alt="Mi cuenta"><br>Mi cuenta</td>
  </tr>
</table>

## Funcionalidades

### Descubrir cafeterías

- Cafeterías cercanas según la ubicación del teléfono, o en cualquier barrio o ciudad con **Elegir zona** (con sugerencias mientras se escribe).
- Categorías según el motivo de la visita: trabajar, estudiar, cita, buen café, comer y pet friendly. En trabajar, estudiar y cita solo se recomiendan lugares con al menos 5 respuestas y un 70 % de opiniones positivas; si ninguno cumple, la app lo dice en lugar de rellenar.
- Etiquetas de comida (Veggie, Vegano, Sin TACC) cuando la comunidad lo confirma.
- Mapa con marcadores, estado abierto o cerrado y búsqueda en la zona que se está viendo.
- Buscador por nombre y ordenamiento por distancia, puntaje de Google o puntaje de BusCafé.
- En zonas muy densas muestra los más cercanos con una sola consulta y ofrece **Buscar más lejos** a pedido.

### Reseñas y comunidad

- Puntaje general y por aspecto (café, comida, atención, comodidad, ruido), para qué sirve el lugar y servicios (Wi-Fi, enchufes, opciones de comida).
- Varias reseñas por persona y café (una por día), que se pueden editar y borrar. Una edición en los primeros 15 minutos no se marca como "editada".
- El borrador se guarda en el teléfono: cerrar la app no pierde lo escrito.
- Pantalla de reseñas ordenable (recientes, mejor y peor puntaje) y favoritos.
- Reportar un problema con una cafetería (cerró, no es un café, datos mal) o sugerir una que falta.

### Moderación

- Filtro de lenguaje ofensivo en reseñas, nombres, reportes y sugerencias.
- Una reseña con denuncias de 5 personas distintas se oculta sola hasta que se revise.
- Un perfil denunciado por 5 personas distintas se suspende 24 horas. Si reincide, se pide confirmación para darlo de baja: la baja definitiva nunca es automática.
- Herramienta de línea de comandos para revisar y resolver todo (`server/scripts/moderation.ts`).

### Cuenta

- Registro con verificación por email, inicio de sesión y recuperación de contraseña por código.
- Edición de nombre, foto de perfil y email (con verificación del email nuevo), cambio de contraseña y eliminación de la cuenta.
- La sesión se renueva sola cada vez que se abre la app.

## Decisiones técnicas

Algunos problemas reales que aparecieron y cómo se resolvieron.

### Bajar el costo de Google Places con datos reales

El informe de facturación mostró que todo el gasto venía de la búsqueda de cercanos: 1.000 consultas gratis por mes y USD 0,04 cada una después. Además, Google devuelve como máximo 20 resultados por consulta, sin páginas siguientes.

- Primero se diseñó una búsqueda que cubre el radio completo sin huecos: un radio que se adapta a la densidad (1,8 veces la distancia del café número 20) cubierto con 7 círculos y un segundo nivel para los que se llenan. Tiene tests que verifican la cobertura punto por punto.
- Esa búsqueda usaba de 7 a 17 consultas en zonas densas. Ahora la búsqueda normal hace **una sola** (los 20 más cercanos, completos hasta la distancia del último) y la completa queda detrás de "Buscar más lejos".
- Tope diario de consultas guardado en Postgres (un `INSERT ... ON CONFLICT`, sin carreras entre pedidos simultáneos), con aviso por email.
- Para el lanzamiento se analizó un catálogo propio respetando los términos de Google (que permiten guardar solo los IDs de los lugares): se midió la cobertura de OpenStreetMap (26 %) y de Overture Maps (~77 %) contra Google en cuatro barrios.

### Sesiones que se pueden cortar al instante

JWT con un `tokenVersion` que se revisa en cada pedido: cambiar o restablecer la contraseña, una suspensión o una baja cierran la sesión en todos los dispositivos en el momento, sin esperar a que venza. Por eso la sesión puede durar 30 días y renovarse sola al abrir la app, sin el esquema de dos tokens.

### Reseñas sin duplicados

Si la red falla al publicar, la app no sabe si la reseña llegó. Cada publicación lleva una clave de idempotencia (UUID) asociada al contenido del borrador: reintentar devuelve la misma reseña en lugar de crear otra.

### Tests contra Postgres real

- Tests de integración de la API con una base falsa en memoria (rápidos, sin dependencias).
- Tests de las consultas delicadas contra **Postgres real** (`*.db.test.ts`): promedios, reseñas ocultas, concurrencia del tope diario.
- El CI aplica todas las migraciones sobre una base vacía y verifica que el schema de Prisma y las migraciones coincidan.

### Actualizaciones por aire sin romper los APK instalados

EAS Update con `runtimeVersion` por huella del código nativo. Antes de cada publicación se compara la huella con la del APK instalado, y los cambios de la API van en encabezados nuevos para que la versión anterior de la app siga funcionando.

## Tecnologías

| | |
|---|---|
| **App** | TypeScript, React Native, Expo (SDK 57), React Navigation, react-native-maps, Expo Location, EAS Build y EAS Update, Jest |
| **API** | Node.js, Express 5, TypeScript, Prisma 7, PostgreSQL, Vitest, Supertest |
| **Servicios** | Google Places API (New), Resend (emails), Supabase Storage (fotos de perfil) |
| **Infraestructura** | Render (API), Supabase (Postgres y storage), GitHub Actions (CI y chequeo diario) |

```text
App (Expo / React Native)
        │  HTTPS + JWT
        ▼
API (Express 5) ──── Postgres (Prisma) · Supabase
        │
        ├── Google Places (cafeterías, fotos, zonas)
        └── Resend (verificación, avisos de moderación)
```

## Estructura del proyecto

```text
buscafe-mobile/
├── mobile/    App (Expo y React Native)
├── server/    API REST (Express y Prisma)
│   ├── prisma/          Schema y migraciones
│   ├── scripts/         Moderación y mantenimiento
│   └── src/test/db/     Tests contra Postgres real
├── docs/      Capturas
└── .github/   CI y chequeo diario de la API
```

## Instalación

### Requisitos

- Node.js 20.19.4 o superior y npm.
- PostgreSQL.
- Una clave de Google Places API (New).
- Para la funcionalidad completa: cuentas de Resend y Supabase.
- Un teléfono Android con Expo Go, o un emulador.

### 1. Clonar el repositorio

```bash
git clone https://github.com/OscarYemha/buscafe-mobile.git
cd buscafe-mobile
```

### 2. Configurar el servidor

```bash
cd server
npm install
cp .env.example .env
```

Completar `server/.env`:

| Variable | Para qué se usa |
|---|---|
| `DATABASE_URL` | Conexión a PostgreSQL que usa la API. |
| `DIRECT_URL` | Conexión directa para las migraciones de Prisma. En local puede ser la misma que `DATABASE_URL`. |
| `GOOGLE_PLACES_API_KEY` | Clave de Google Places (API nueva). |
| `JWT_SECRET` | Secreto para firmar las sesiones. |
| `VERIFICATION_CODE_SECRET` | Secreto para el hash de los códigos de verificación (`openssl rand -hex 32`). |
| `RESEND_API_KEY` | Clave de Resend para enviar los emails. |
| `SUPABASE_URL` y `SUPABASE_SECRET_KEY` | Proyecto de Supabase para las fotos de perfil. |
| `AVATAR_BUCKET` | Bucket de las fotos. En local, uno distinto del de producción (por ejemplo `avatars-dev`). |
| `MODERATION_EMAIL` | Adónde llegan los avisos de moderación, reportes y sugerencias. |

Generar el cliente de Prisma, aplicar las migraciones e iniciar el servidor (puerto `3001`):

```bash
npx prisma generate --config prisma7.config.ts
npx prisma migrate deploy --config prisma7.config.ts
npm run dev
```

### 3. Configurar la app

En otra terminal:

```bash
cd mobile
npm install
cp .env.example .env
```

Indicar en `mobile/.env` la dirección del servidor (el teléfono y la computadora en la misma red):

```env
EXPO_PUBLIC_API_URL=http://TU_IP_LOCAL:3001
```

```bash
npm start
```

> En Expo Go el mapa se ve gris: la app usa `react-native-maps` 1.29 y Expo Go trae la 1.27. Para probar el mapa hace falta un APK o un development build.

## Tests

```bash
# API
cd server
npm test            # integración, con base en memoria
npm run build

# Consultas contra Postgres real (base local con "test" en el nombre)
TEST_DATABASE_URL=postgresql://usuario:clave@localhost:5432/buscafe_test npm run test:db

# App
cd mobile
npx tsc --noEmit
npx jest
```

En la app no hay script `npm test` a propósito: los scripts de `package.json` forman parte de la huella del código nativo que usa EAS Update, y cambiarlos dejaría sin actualizaciones a los APK ya instalados.

## API

| Área | Rutas principales |
|---|---|
| Cafeterías | `GET /cafes/nearby` (`?expanded=true` para buscar más lejos), `GET /cafes/search`, `GET /cafes/place/:id`, `GET /cafes/place/:id/photo/:index`, `POST /cafes/place/:id/report` |
| Zonas | `GET /zones`, `GET /zones/:placeId` |
| Reseñas | `POST /reviews`, `PATCH /reviews/:id`, `DELETE /reviews/:id`, `POST /reviews/:id/report` |
| Favoritos | `GET /favorites`, `POST /favorites`, `DELETE /favorites/:googlePlaceId` |
| Sugerencias | `POST /suggestions` |
| Usuarios | Registro, verificación de email, login, recuperación de contraseña y `/users/me` (perfil, foto, email, contraseña, mis reseñas y eliminación de la cuenta) |
| Estado | `GET /health` (incluye un chequeo de la base de datos) |

## Próximos pasos

- Versión de prueba con otras personas.
- Catálogo propio de cafeterías para que buscar no dependa de Google en cada consulta.
- Actualizar a Expo SDK 58 y publicar en Google Play.

## Autor

**Oscar Ismael Yemha**

- GitHub: [OscarYemha](https://github.com/OscarYemha)
- LinkedIn: [oscarismaelyemha](https://www.linkedin.com/in/oscarismaelyemha/)
