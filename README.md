# Sistema de Control de Pollo

Aplicación React + Vite + Supabase para gestionar pedidos de pollo, despacho, recepción, inventario y operación por sucursal.

## Desarrollo

1. Instala dependencias con `npm install`.
2. Instala las dependencias de la API con `npm --prefix server install`.
3. Inicia la base aislada con `npm run db:local:start` y aplica su esquema con `npm run db:local:reset`. Este reset afecta únicamente la base local `pruebas-local` y elimina sus datos de prueba.
4. Copia `.env.example` como `.env.development.local` y configura `VITE_SUPABASE_URL=http://127.0.0.1:55321` y la clave `anon` que muestra `npx --yes supabase@3.5.0 --workdir pruebas-local status`.
5. Ejecuta `npm run dev` para iniciar Vite y Express juntos automaticamente. La app y la API locales rechazan conexiones a Supabase remoto.

La base de pruebas `pruebas-local` usa puertos distintos de la instancia local anterior. Su esquema inicial se exportó desde producción en modo solo lectura; no contiene pedidos, usuarios ni otros datos de producción. No conectes esta base local a producción ni ejecutes `db push` contra el proyecto alojado.

En desarrollo, Express valida la sesión Supabase del usuario y no guarda una clave `service_role`. En producción, la confirmación de devoluciones usa la Edge Function `confirmar-devolucion`, que también verifica la sesión y los permisos del usuario. Ambos servicios ejecutan el mismo cálculo compartido. El endpoint requiere las migraciones SQL de Fase 1, Fase 2 y Fase 3.

## Seguridad de contraseñas

Supabase Auth almacena las contraseñas de forma segura; la aplicación no debe hashearlas manualmente ni guardarlas en los perfiles. Las contraseñas nuevas deben tener al menos 8 caracteres e incluir una mayúscula, una minúscula y un número. La misma regla se valida al crear o restablecer usuarios desde la función administrativa.

`supabase/config.toml` configura esta política para Supabase local. En el proyecto alojado, configura también **Authentication → Settings → Password** con mínimo 8 caracteres y requisitos de mayúscula, minúscula y número; el archivo local no cambia automáticamente la configuración alojada.

## Instalar la aplicación

La aplicación se puede instalar como PWA desde el navegador en celular o computadora. En producción, el sitio debe publicarse con HTTPS. En iPhone/iPad se instala desde Safari con **Compartir → Añadir a pantalla de inicio**; en Android y escritorio, usa la opción **Instalar aplicación** del navegador. La instalación no habilita el uso sin conexión: las funciones que consultan Supabase requieren internet.

Comprobaciones disponibles:

- `npm run lint`
- `npm run build`

## Docker

Docker Compose también está configurado para la base local de pruebas, nunca para producción. Primero inicia la base con `npm run db:local:start` y configura `.env.development.local` como en **Desarrollo**.

Construye y ejecuta los contenedores locales pasando explícitamente el archivo de pruebas:

```bash
docker compose --env-file .env.development.local up -d --build
```

3. Abre la aplicación en `http://localhost:8080`.
4. Detén solo la aplicación con `docker compose down`; para detener la base local usa `npm run db:local:stop`.

Para cambiar el puerto publicado:

```bash
docker compose --env-file .env.development.local up -d --build
```

La URL de Supabase del contenedor está fijada al endpoint local; aunque `.env` contenga credenciales de producción, la app local no las usará para conectarse allí. Las variables `VITE_*` se incorporan durante la compilación; después de modificarlas, reconstruye con el mismo comando `--env-file`.

## Flujos de sucursal y dueño

- El dueño crea pedidos y elige una de sus sucursales asignadas.
- El dueño define una meta mensual de pollo en unidades para cada sucursal. El avance suma las unidades realmente recibidas durante el mes elegido.
- La sucursal puede crear pedidos de emergencia y confirmar la recepción con evidencia.
- El panel principal de la sucursal muestra accesos en tarjetas; el pedido de emergencia se mantiene como botón de acción independiente.
- El formulario para recibir el pedido se abre en una ventana modal. Al confirmarse, el comprobante queda disponible para administración, superadministración y el dueño de la sucursal; despacho también recibe los comprobantes de todas las sucursales y puede imprimirlos.
- Después de pasar el pedido a **En preparación**, el operador de planta informa o actualiza los minutos estimados para dejarlo listo. La sucursal, el dueño, despacho y los demás usuarios que consultan el pedido ven el tiempo restante y la hora aproximada.
- Al registrar la salida de un pedido, despacho ingresa los minutos estimados de viaje. La sucursal ve el tiempo restante y la hora aproximada de llegada mientras el pedido está en camino.
- La sucursal lleva una planilla diaria de pollo crudo. El saldo inicial se toma del último cierre, las recepciones confirmadas se agregan automáticamente y el cierre registra el ajuste del conteo físico. El pollo rostizado se gestiona por su flujo separado de rosticero.
- El despacho descuenta unidades del inventario de planta; al confirmar la recepción, las unidades recibidas se agregan al inventario de la sucursal.

## Cambios de base de datos

Los archivos SQL de `supabase/` se ejecutan manualmente en el SQL Editor de Supabase; la aplicación no los aplica automáticamente.

Para ver y registrar pagos de recargos y multas, aplica primero `supabase/PEDIDOS_MULTAS_FUERA_HORARIO.sql`, luego `supabase/PAGOS_MULTAS_PEDIDOS_Y_REVISIONES.sql`, después `supabase/PAGOS_MULTAS_REVISION_AREAS_AFECTADAS.sql` y finalmente `supabase/PAGOS_MULTAS_PEDIDOS_DETALLE_DUENO.sql`. Las migraciones posteriores agregan el filtro de dueño y las áreas afectadas de las revisiones, además del desglose de pedidos y sus minutos de retraso. Si las dos primeras ya están aplicadas, no las repitas.

Para habilitar Gestión de Devoluciones en el historial de ingresos, ejecuta primero `supabase/RECEPCION_PLANTA_DETALLE_POR_LOTE.sql` si aún no está aplicado y luego `supabase/RECEPCION_PLANTA_DEVOLUCIONES.sql`. La segunda migración crea el cierre de devolución relacionado con cada recibo y su función de validación; no modifica los kilos, unidades ni inventario originales.

Para consolidar el peso y monto final, también se requiere `supabase/RECEPCION_PLANTA_PESO_NETO_FINAL.sql`. La Fase 3 conserva los valores originales, calcula `Peso Neto Final = Peso Neto 1 - Peso Neto 2` y actualiza inventario con el peso y unidades finales. La pestaña de ventas sigue separada. Si estas migraciones ya se ejecutaron en producción, no las vuelvas a ejecutar; el workflow no inserta ni copia registros de prueba.

La Edge Function `confirmar-devolucion` se despliega junto al frontend al actualizar `main`. El workflow necesita los secretos `SUPABASE_ACCESS_TOKEN` y `SUPABASE_PROJECT_REF`, además de los secretos de Cloudflare y Supabase que ya exige. Para desplegarla manualmente, usa la Supabase CLI autenticada: `supabase functions deploy confirmar-devolucion --remote=<project-ref>`.

Para que cada recepción de pedido (completa o con faltantes) genere un aviso con su comprobante para el administrador, superadministrador y dueño asignado, ejecuta `supabase/AVISOS_CALIDAD_SUCURSAL.sql` en Supabase. Para entregar también esos recibos a todos los despachadores activos, ejecuta `supabase/AVISAR_RECEPCION_A_DESPACHADORES.sql`. Este último SQL se puede volver a ejecutar: además de avisar sobre recepciones nuevas, recupera los recibos anteriores que todavía no estaban en despacho y muestra cuántos tiene cada despachador. Ambos SQL se ejecutan manualmente; la impresión está disponible desde la tarjeta del recibo en las bandejas de avisos.

Para habilitar las estimaciones de preparación y llegada, ejecuta `supabase/ESTIMAR_LLEGADA_PEDIDO.sql` en Supabase antes de publicar la aplicación. Primero el operador de planta cambia el pedido a **En preparación** y luego informa los minutos restantes; al registrar la salida, despacho indica los minutos de viaje. El sistema guarda ambas horas calculadas en la base de datos.

Para habilitar el archivado individual de ingresos de planta, ejecuta `supabase/RECEPCIONES_PLANTA_ARCHIVAR.sql`. El administrador y el superadministrador pueden consultar los recibos archivados; el operador de planta y el superadministrador pueden archivarlos o restaurarlos. Esto solo los organiza en el historial y no modifica las recepciones ni el inventario.

El total a pagar por una recepción se calcula como `Peso Neto 1 × precio por kilo`, descontando 2 kg por caja; no se usa el peso bruto. `RECEPCION_PLANTA_DETALLE_POR_LOTE.sql` ya crea esta fórmula para instalaciones nuevas. Si el detalle por lote ya está instalado con la fórmula anterior basada en peso bruto, ejecuta una sola vez `RECEPCION_PLANTA_PAGO_NETO.sql` para actualizarla y recalcular los montos existentes; no vuelvas a ejecutar la migración de detalle para ese propósito.

Para habilitar la edición de ingresos de planta, asegúrate de tener aplicados `supabase/GESTION_PROVEEDORES.sql`, `supabase/RECEPCION_PLANTA_DETALLE_POR_LOTE.sql` y `supabase/RECEPCION_PLANTA_DEVOLUCIONES.sql`, además de `supabase/RECEPCION_PLANTA_PAGO_NETO.sql` cuando corresponda actualizar la fórmula existente. También deben estar aplicados `supabase/PLANILLA_COMPRAS_MANUAL.sql`, `supabase/PLANILLAS_CIERRE.sql` y `supabase/PLANILLAS_COMPRAS_ARCHIVAR.sql`; después ejecuta `supabase/RECEPCION_PLANTA_EDITAR.sql`. El operador de planta, administración y superadministración podrán corregir proveedor, recibo, cantidades por lote, precio y observaciones. Las fotos y firmas se conservan; no se permite editar ingresos con devolución confirmada ni de semanas cerradas o archivadas. La actualización recalcula el inventario y monto mediante los triggers existentes. Ejecuta el SQL manualmente en Supabase.

Para guardar la firma dibujada e imprimir reportes de Rosticero, asegúrate de tener creado el bucket con `supabase/STORAGE_VIDEOS.sql` y ejecuta `supabase/FIRMA_ROSTICERO.sql`. La firma se guarda como PNG en el bucket `revisiones-videos`; el administrador y el superadministrador pueden consultar reportes activos y archivados, pero no archivarlos, restaurarlos ni eliminarlos.

Para habilitar los cambios de metas e inventario, sobre una base que ya tenga instalados los flujos de pedidos e inventario de planta:

1. Reejecuta `supabase/EMERGENCIA_INVENTARIO.sql` para actualizar el permiso de pedidos de emergencia.
2. Ejecuta `supabase/METAS_SUCURSAL.sql` para crear o actualizar las metas mensuales.
3. Asegúrate de tener aplicados `supabase/PLANILLAS_AUTOMATICAS_MANUALES.sql`, `supabase/INVENTARIO_PREPARACION_PEDIDOS.sql` y `supabase/DISPONIBILIDAD_PLANTA_DUENO.sql`.
4. Ejecuta `supabase/INVENTARIO_DIARIO_SUCURSALES.sql` después de esas migraciones para activar las planillas diarias de pollo crudo, ingresos manuales auditables, recepción automática y ajustes de cierre.
5. Ejecuta `supabase/COORDINAR_DISPONIBILIDAD_PEDIDOS.sql` después de `INVENTARIO_DIARIO_SUCURSALES.sql`. Ambos definen la función de disponibilidad; este último paso conserva el acceso de sucursal y valida en el servidor los pedidos normales y de emergencia. Si vuelves a ejecutar `INVENTARIO_DIARIO_SUCURSALES.sql`, vuelve a ejecutar después `COORDINAR_DISPONIBILIDAD_PEDIDOS.sql`. Para mantener los pedidos normales sin bloqueo por stock y ocultar la disponibilidad de planta a los dueños, ejecuta `supabase/PEDIDOS_SIN_BLOQUEO_POR_STOCK_CLIENTE.sql`. Después ejecuta `supabase/PEDIDOS_FECHA_REQUERIDA_FUTURA.sql` para exigir una fecha requerida desde mañana.
6. Ejecuta `supabase/INVENTARIO_GUARDAR_BORRADOR.sql` para que la sucursal pueda guardar una planilla con el conteo todavía vacío, sin ajustar el stock.
7. Ejecuta `supabase/CORREGIR_CONTINUIDAD_INVENTARIO_SUCURSAL.sql` después de las migraciones de inventario y de ingresos automáticos. Esta migración hace que el saldo inicial use el último inventario cerrado y requiere cerrar los inventarios anteriores pendientes antes de iniciar uno nuevo.
8. Como último paso, ejecuta `supabase/VALIDAR_DESPACHO_PEDIDO.sql`, después de los SQL que crean o actualizan el despacho. Valida que un despacho vinculado a un pedido no exceda las unidades solicitadas y que no se registre un segundo despacho cuando el pedido ya salió.

El inventario operativo de planta usa un único saldo global. El proveedor queda registrado en el recibo de ingreso para trazabilidad, pero no divide el stock de planta ni determina su disponibilidad.

Si el inventario diario ya está instalado, ejecuta `supabase/INVENTARIO_GUARDAR_BORRADOR.sql` si aún no está aplicado y luego `supabase/CORREGIR_CONTINUIDAD_INVENTARIO_SUCURSAL.sql` para corregir la continuidad entre cierres y días nuevos.

La sucursal inicia una planilla por día con hora de corte. En la columna **Ingreso manual** se muestran las recepciones confirmadas por el sistema y se puede anotar un ingreso externo; ambos se reflejan en el disponible. La observación del ingreso manual es opcional; si se escribe, se guarda. **Guardar conteo** conserva el conteo físico y los ingresos, pero no cierra el día ni cambia el saldo. La X guarda el borrador —incluidos ingresos manuales y observaciones, aunque el conteo siga vacío— y vuelve a la lista de inventarios diarios; no navega a pedidos ni ajusta el stock. Desde la lista, **Abrir** recupera únicamente los datos de esa fecha para continuar editando la misma planilla. **Cerrar día y ajustar stock** es una acción separada: bloquea la planilla y aplica el conteo físico como saldo, dejando auditada la diferencia. No se puede iniciar el inventario de un día nuevo mientras quede uno anterior abierto; primero hay que abrirlo desde el historial, hacer el conteo físico y cerrarlo. La X junto al campo manual limpia el valor aún no guardado. **Borrar planilla** permite reiniciar únicamente la planilla abierta de hoy: conserva las recepciones automáticas y marca los ingresos manuales como anulados para mantener su auditoría; no permite borrar cierres ni registros anteriores. El historial ofrece filtros por fecha, texto y estado. Las diferencias del historial son cantidades en unidades; no se muestra un monto monetario porque estos registros no tienen un precio asociado. El saldo inicial parte del último cierre. El pollo rostizado se mantiene en el reporte del rol rosticero y no se suma al inventario de pollo crudo.

Administración, superadministración y el dueño pueden consultar los inventarios diarios desde **Inventarios diarios**. La sucursal tiene un acceso **Inventario general** en el panel de pedidos, de solo lectura y limitado por RLS a su sucursal. El dueño solo ve las sucursales que tiene asignadas. Administración, superadministración y dueño pueden archivar o restaurar registros; archivar organiza la lista, pero no altera cantidades ni stock. Para habilitar el inventario general, los campos de archivo y su permiso seguro, vuelve a ejecutar `supabase/INVENTARIO_DIARIO_SUCURSALES.sql` en Supabase SQL Editor y, al terminar, vuelve a ejecutar `supabase/COORDINAR_DISPONIBILIDAD_PEDIDOS.sql` para conservar la función de disponibilidad y el acceso de sucursal. Ejecútalos uno después del otro, nunca en paralelo.

En la consulta general, **Saldo actual** usa solo el registro más reciente de cada sucursal; no suma varios días del historial. Cada fila explica el saldo inicial, las recepciones, el ingreso manual, el disponible teórico y el conteo físico. Si el conteo de un cierre no coincide con el saldo inicial del inventario siguiente, la fila queda marcada para revisar el registro y confirmar físicamente el saldo.

El dueño consulta el inventario general de sus sucursales en el panel de inventario. Revisa y prueba los cambios en Supabase antes de usarlos en producción.
