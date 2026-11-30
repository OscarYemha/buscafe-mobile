# BusCafé

App para descubrir cafeterías. `mobile/` (Expo 57, React Native) y
`server/` (Express 5, Prisma 7, Postgres). Autor: Oscar. Respondé en castellano rioplatense.

`react-native-maps` va en 1.29 a propósito aunque Expo 57 espere 1.27.2:
la 1.27 tenía problemas de renderizado en el mapa. Está excluido de los
chequeos de Expo (`expo.install.exclude` en mobile/package.json); no
bajarlo con `expo install --fix`.

## Cómo trabajamos
- Modo mixto: los cambios chicos o los que quiero entender, explicámelos
  y dejame escribirlos a mí (decime archivo, lugar y qué poner). Los
  grandes o repetitivos (tests, refactors) los hacés vos.
- Antes de cambios no triviales: proponé un plan y esperá mi OK.
- Un commit por paso, mensajes estilo Conventional Commits en castellano.
- Al terminar: `npm test` y `npm run build` en server/; `npx tsc --noEmit`
  y `npx jest` en mobile/ (no hay script `test` a propósito: ver jest.config.js).
  Lo mismo corre en GitHub Actions en cada PR (.github/workflows/ci.yml):
  no mergear con la cruz roja. Los tests no pueden depender de server/.env
  (el CI no lo tiene): mockear prisma, supabase y email como los demás.
- Tests contra Postgres real: `*.db.test.ts` en server/src/test/db/, con
  `npm run test:db`. Necesitan TEST_DATABASE_URL apuntando a una base local
  con "test" en el nombre (vacían las tablas; guard.ts se niega a otra).
  En local: `TEST_DATABASE_URL=postgresql://buscafe_user:...@localhost:5432/buscafe_test`
  (la base ya existe; después de cada migración nueva, aplicarla también
  ahí con DIRECT_URL apuntando a buscafe_test). En el CI corren solos,
  junto con las migraciones desde cero y el chequeo de que schema y
  migraciones coinciden. Cada consulta nueva o delicada: un test acá.

## Base de datos: reglas estrictas
- server/.env apunta a Postgres LOCAL (localhost:5432). Las URLs de
  Supabase (producción) están comentadas: nunca las uses.
- Antes de cualquier comando de Prisma que escriba, verificá que
  DIRECT_URL sea localhost. Las migraciones se aplican en local con
  `npx prisma migrate deploy --config prisma7.config.ts`; a producción
  las aplica Oscar durante el deploy.
- Si Postgres no responde (ECONNREFUSED): `sudo systemctl start postgresql`.
- Storage: el server local usa el mismo proyecto de Supabase que
  producción. En server/.env tiene que estar `AVATAR_BUCKET=avatars-dev`:
  con el bucket de producción (`avatars`), borrar una cuenta de prueba
  borraría las fotos del usuario real con el mismo ID. El server avisa al
  arrancar si falta.
- Moderación: una reseña con 5 denuncias se oculta sola y llega un mail
  a MODERATION_EMAIL (variable en Render). Un perfil con 5 personas
  distintas que denunciaron sus reseñas se suspende solo 24 h; si
  reincide, llega un mail para confirmar la baja (nunca automática).
  Todo se revisa con `npx tsx scripts/moderation.ts` en server/ con
  PROD_DATABASE_URL: lista reseñas y usuarios; `--restore`/`--delete <id>`
  para reseñas, `--ban-user`/`--unsuspend-user <id>` para usuarios. Las
  palabras bloqueadas están en server/src/services/profanityFilter.ts:
  cada palabra nueva, con test.
- Reportes y sugerencias de cafeterías: llegan por mail y se resuelven
  con el mismo script (`--find-place "nombre, dirección"` para el ID de
  Google, `--hide-cafe`/`--allow-cafe <id>`, `--dismiss-…`). Un lugar
  habilitado aparece siempre al buscarlo por nombre, pero en "Cerca de
  vos" solo si Google lo devuelve al buscar cafeterías.
- Fotos huérfanas en producción: `npx tsx scripts/clean-orphan-avatars.ts`
  en server/ con PROD_DATABASE_URL (solo lista; `--apply` borra). Se
  corrió el 2026-11-26: borró 6 archivos y quedó solo la foto actual.

## APK y actualizaciones (EAS)
- APK: `npx eas-cli build -p android --profile preview` (gasta un build del
  cupo mensual). Hace falta uno nuevo solo si cambia algo nativo (SDK,
  paquetes con código nativo, app.config.js).
- Cambios de JS: en mobile/ correr
  `npx eas-cli update --channel preview --environment preview --platform android --message "..."`
  (o `npm run update:preview` si eas-cli está instalado global). Nunca sin
  `--environment preview`: usaría la IP local de mobile/.env y la app de
  producción dejaría de andar.
- runtimeVersion usa la política "fingerprint": si cambió algo nativo,
  la actualización no le llega a los APK viejos (hace falta APK nuevo).
  Ojo: los `scripts` de mobile/package.json también entran en el
  fingerprint; cambiarlos rompe la compatibilidad con los APK instalados.
  Antes de publicar, verificar con
  `npx eas-cli fingerprint:compare --build-id <id> --environment preview`.

## Deploy (Render, auto-deploy desde master)
Mergear a master despliega. Procedimiento: desactivar auto-deploy →
cargar variables nuevas en Render → mergear → aplicar migración en
producción → deploy manual → verificar → reactivar auto-deploy.
Nunca mergees a master sin que Oscar lo pida.

Supabase (plan gratuito) pausa el proyecto tras ~7 días sin uso. Lo
evita `.github/workflows/keepalive.yml`, que pinga GET /health a diario.
GitHub desactiva ese workflow si el repo pasa 60 días sin commits:
si llega el aviso, reactivarlo en Actions.

## Pendiente
- Actualizar a Expo SDK 58 (tarea aparte; el APK actual ya está validado).
  Expo Go del Play Store solo soporta el último SDK. Revisar qué versión
  de react-native-maps espera el 58 y si se puede sacar la exclusión.
- Antes de una prueba con otras personas: dominio propio verificado en
  Resend (hoy los mails salen de onboarding@resend.dev y solo le llegan
  al dueño de la cuenta), alertas de presupuesto en Google Cloud y ver si
  el plan de Render duerme el server.
- Nombre de la app: "BUSCAFES" está registrada en el INPI (clase 35,
  concedida hasta 2035, de un particular) y buscafes.com.ar está tomado:
  conviene cambiar el nombre antes de comprar dominio y publicar.
  Candidatos con .com.ar y .app libres (nov 2026): Pocillo, Cafenauta,
  Cafezona. Falta que Oscar los busque en el INPI (clases 9, 42 y 43).
  Competencia directa: Cafeteamo, Cafeteando, Buen Café.
- Política de privacidad publicada (la app usa ubicación, email y fotos).
- Moderación, siguiente paso si hay volumen: clasificar reseñas con IA.
  El bloqueo entre usuarios se descartó (nov 2026): la suspensión por
  denuncias cubre lo que pide Google Play.
- Defensas contra bots en reseñas (hoy: email verificado para tener
  sesión y límites por usuario). Al publicar en el Play Store: Play
  Integrity (necesita APK nuevo; conviene junto con el SDK 58). Antes, si
  hace falta: marcar para revisión de Oscar las reseñas sospechosas
  (cuenta recién creada, muchas desde la misma IP, textos repetidos).
