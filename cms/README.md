# UVB Studio

El [Studio UVB](https://studio-dev-66e2c5b8.up.railway.app) y [Directus](https://directus-dev-ab5ce578.up.railway.app/admin/) comparten la instancia del proyecto Railway `uvb-cms`, entorno `dev`. PostgreSQL y los archivos tienen volúmenes persistentes.

## Edición

1. Abre el Editor visual y elige una página.
2. Haz clic en un texto marcado para editarlo en el diseño de Astro. Haz clic en una imagen marcada para subir su reemplazo.
3. Revisa el resultado en ordenador, tableta o móvil. Guarda el borrador o elige **Actualizar vista previa** para preparar los cambios y solicitar el despliegue de `dev2`.

El Studio se autentica con Directus y guarda con el token del editor. La identidad de compilación tiene acceso a la colección de publicaciones y a las imágenes. Los borradores e inscripciones se guardan en colecciones privadas. Astro copia los recursos seleccionados durante la compilación. Las correcciones publicadas pasan a la vista previa cuando Vercel completa la compilación.

## Boletín, mapa y redes

El boletín reúne las suscripciones consentidas de `/boletin/` y los borradores de campaña. El envío de campañas se configurará en una fase posterior. El mapa reutiliza el editor O7; los documentos y sus revisiones se guardan en Directus. Redes gestiona los perfiles públicos y conserva los borradores por plataforma. La publicación directa requiere la conexión OAuth de las cuentas UVB.

## Olivia IA

La vista previa llama a una instancia UVB de Olivia 3.6.0 en el VPS de O7. Los mensajes requieren consentimiento. La instancia usa una base y credenciales dedicadas e indexa las páginas públicas a partir de `astro/dist/_studio/knowledge.json`. Después de actualizar la base de conocimiento, `services/olivia/build-knowledge.py` genera el manifiesto para la instancia UVB.

Todas las variables de escritura y las credenciales quedan en los servicios privados de Railway u O7, o en las variables sensibles de Vercel para `dev2`.
