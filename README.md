# Plantilla de reservas multi-salón

Una sola web/PWA, mobile-first y bilingüe (inglés y español), para peluquerías, barberías y salones de manicure.
Cada salón es una cuenta dentro del mismo sistema. La agenda nativa es la única fuente de verdad: las citas
de la web, del teléfono y del mostrador pasan por el mismo motor y la misma regla anti-choques.

Todo corre en Cloudflare: **Workers** (Next.js con OpenNext), **D1** (datos), **R2** (imágenes del catálogo de estilos),
**Email Service** (códigos de acceso y avisos) y **Cron Triggers** (recordatorios de 24 h). El inicio de sesión es
propio (código de 6 dígitos por email), sin servicios externos.

La parte visual es un esqueleto sin diseño final: cabecera compacta, bloque principal, pestañas de servicios,
selector de fecha y hora, mis citas y barra inferior por rol. Nombre, logo, color y textos salen de la configuración
de cada salón.

## Cómo funciona la reserva sin choques

- Cada servicio es una secuencia de **tramos** (por ejemplo, lavado 10 min en el área de lavado + corte 30 min en la silla).
  Cada tramo ocupa al estilista, una unidad de área compartida, o ambos.
- El motor (`src/lib/engine/availability.ts`, funciones puras con pruebas) solo ofrece horas en las que caben todos los tramos.
- Cada ocupación es una fila en `occupancies`. Unos **triggers de la base** (`migrations/0001_init.sql`) rechazan cualquier fila
  que se cruce con otra del mismo estilista o de la misma unidad. D1 ejecuta las escrituras de una en una, así que no hay carreras:
  si dos personas confirman a la vez, la segunda recibe "elige otra hora" con las siguientes libres.
- Reservar por la web crea un **apartado** de 5 minutos (configurable). Si no se confirma, se libera solo.
- Reprogramar y mover son atómicos: la hora vieja se libera solo si la nueva cabe.
- El tramo de **reposo** (color, permanente) puede liberar al estilista si el salón lo activa (apagado por defecto).
- Estilistas y gerente pueden **forzar** fuera de turno u horario (queda en el registro), pero nunca un solape.
- Sin hueco, el personal puede guardar la cita como **pendiente de acomodo**; el gerente recibe aviso cuando ya cabe.

## Roles y rutas

Cada rol entra en su propio shell, protegido en el servidor (no solo escondiendo botones).

| Rol | Rutas |
| --- | --- |
| Público / cliente | `/`, `/servicios?tab=hair\|barber\|nails`, `/servicios/{id}`, `/reservar`, `/entrar`, `/mis-citas`, `/perfil`, `/consulta` |
| Estilista | `/staff/hoy`, `/staff/agenda`, `/staff/cita/{id}`, `/staff/mover/{id}`, `/staff/nueva`, `/staff/perfil` |
| Gerente | `/admin/panel`, `/admin/agenda`, `/admin/cita/{id}`, `/admin/mover/{id}`, `/admin/nueva`, `/admin/catalogo`, `/admin/personal`, `/admin/espacios`, `/admin/reglas`, `/admin/vitrina`, `/admin/reportes`, `/admin/consulta` |

Todas cuelgan de `/s/{salon}`, o de la raíz si el salón usa un subdominio (`{salon}.ROOT_DOMAIN`) o su propio dominio
(`salons.domain`). Lo resuelve `src/proxy.ts`.

## Desarrollo local

```bash
npm install
npm run db:migrate:local     # crea las tablas en el D1 local
npm run db:seed:local        # salón de ejemplo "demo" con datos ficticios
npm run dev                  # http://localhost:3000/s/demo
npm test                     # motor + reservas contra SQLite local
npm run preview              # build real de Workers en local (wrangler dev)
```

En local, el código de acceso se muestra en pantalla. Cuentas de ejemplo: `manager@demo.test`, `stylist1@demo.test`,
`stylist2@demo.test`, `stylist3@demo.test`, `client@demo.test`.

## Publicar en Cloudflare

La demo se publica con Workers Builds: cada push a `main` construye y despliega solo.

- Worker: `plantilla-salones`. Base D1: `salones` (su id ya está en `wrangler.jsonc`).
- Comando de build: `npx opennextjs-cloudflare build`
- Comando de deploy: `npx wrangler d1 migrations apply salones --remote && npx opennextjs-cloudflare deploy`
  (aplica las migraciones nuevas antes de publicar).
- Secretos del Worker: `AUTH_SECRET` (cadena larga aleatoria) y `VAPID_PRIVATE_KEY`.
  La clave VAPID pública va en `NEXT_PUBLIC_VAPID_PUBLIC_KEY` en `wrangler.jsonc`.
- Apagados en la demo (descomentar en `wrangler.jsonc` cuando estén listos):
  - R2 `salones-media` para subir fotos del catálogo. Sin R2, los estilos se agregan con una URL de imagen.
  - Email Service (`send_email`), que necesita un dominio remitente y `MAIL_FROM`. Sin él, los correos solo se registran.

Desde una terminal con `npx wrangler login` también sirve `npm run db:migrate:remote` y `npm run deploy`.

Crear un salón: `npx tsx db/seed.ts misalon > s.sql`, editar nombre y datos, y `npx wrangler d1 execute salones --remote --file s.sql`.

`DEMO_LOGIN=1` muestra el código en pantalla solo para emails `*.test` (útil en la demo). Ponlo en `0` en producción.

## Estructura

```
migrations/            esquema D1 y triggers anti-choques
db/seed.ts             salón de ejemplo (ficticio)
src/lib/engine/        motor de disponibilidad y utilidades de hora (puro, con pruebas)
src/lib/server/        datos D1, reservas, auth, avisos, email
src/app/s/[salon]/     shells por rol: (client), staff, admin
src/components/        esqueleto, asistente de reserva, agenda
src/i18n/dict.ts       textos de interfaz en inglés y español
custom-worker.ts       entrada del Worker + cron de recordatorios
test/                  pruebas de integración
```

## Pendiente o fuera de alcance

- Ausencias, depósitos y pagos; límites a lo que cambia el estilista; WhatsApp o SMS.
- Una cita lleva un servicio; combinar varios servicios en una cita queda para la siguiente fase.
- Bloqueos por formulario (no por arrastre en la agenda).
- Consulta visual: muestra el estilo del catálogo junto a la foto del cliente con un control deslizante; la foto nunca sale del navegador.
- Revisar con cada salón la lista de supuestos de la especificación antes de producción.
