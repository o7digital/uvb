# UVB Studio

El [Studio UVB](https://studio-dev-66e2c5b8.up.railway.app) y [Directus](https://directus-dev-ab5ce578.up.railway.app/admin/) comparten la instancia del proyecto Railway `uvb-cms`, entorno `dev`. PostgreSQL y los archivos tienen volúmenes persistentes.

## Edición

1. Abre el Editor visual. En **Navegar**, haz clic en Reynosa o Tampico y sigue el menú, las fichas y los enlaces del campus. **Buscar página** permite llegar directamente a las páginas del campus seleccionado.
2. Activa **Editar** y selecciona el elemento en su posición dentro de la página. Puedes editar textos, enlaces y textos de ayuda de los formularios, o reemplazar imágenes y fondos desde el inspector.
3. Revisa el resultado en ordenador, tableta o móvil. Los cambios aún sin guardar se conservan al cambiar de página dentro del Editor visual. **Guardar borrador** guarda la página abierta; **Actualizar vista previa** prepara sus cambios y solicita el despliegue de `dev2`.

La vista previa incluye 34 páginas públicas de Tampico bajo `/tampico/`. Se construyen cuando `UVB_TAMPICO_PREVIEW=true` en `dev2` y quedan fuera del sitemap. Studio guarda estas ediciones en Directus para la vista previa de Astro. El portal existente de Tampico mantiene su propio despliegue.

El Studio se autentica con Directus y guarda con el token del editor. La identidad de compilación tiene acceso a la colección de publicaciones y a las imágenes. Los borradores e inscripciones se guardan en colecciones privadas. Astro copia los recursos seleccionados durante la compilación. Las correcciones publicadas pasan a la vista previa cuando Vercel completa la compilación.

## Boletín, mapa y redes

El boletín reúne las suscripciones consentidas de `/boletin/` y los borradores de campaña. El envío de campañas se configurará en una fase posterior. El mapa reutiliza el editor O7; los documentos y sus revisiones se guardan en Directus. Redes gestiona los perfiles públicos y conserva los borradores por plataforma. La publicación directa requiere la conexión OAuth de las cuentas UVB.

## Olivia IA

La vista previa llama a una instancia UVB de Olivia 3.6.0 en el VPS de O7. Los mensajes requieren consentimiento. La instancia usa una base y credenciales dedicadas e indexa las páginas públicas a partir de `astro/dist/_studio/knowledge.json`. Después de actualizar la base de conocimiento, `services/olivia/build-knowledge.py` genera el manifiesto para la instancia UVB.

Todas las variables de escritura y las credenciales quedan en los servicios privados de Railway u O7, o en las variables sensibles de Vercel para `dev2`.
