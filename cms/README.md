# UVB Studio

El [Studio UVB](https://studio-dev-66e2c5b8.up.railway.app) y [Directus](https://directus-dev-ab5ce578.up.railway.app/admin/) comparten la instancia del proyecto Railway `uvb-cms`, entorno `dev`. PostgreSQL y los archivos tienen volúmenes persistentes.

## Edición

1. Abre el Editor visual. En **Navegar**, haz clic en Reynosa o Tampico y sigue el menú, las fichas y los enlaces del campus. **Buscar página** permite llegar directamente a las páginas del campus seleccionado.
2. En **Editar**, las secciones y enlaces se marcan en verde, el texto y los medios en azul, y el SEO en rojo. Abre **SEO · Acceso protegido** para editar el título y la descripción. El acceso a SEO caduca a los 15 minutos. Selecciona una sección para subir o sustituir un MP4 o WebM de hasta 50 MB.
3. Revisa el resultado en ordenador, tableta o móvil. Los cambios aún sin guardar se conservan al cambiar de página dentro del Editor visual. **Guardar borrador** guarda la página abierta; **Actualizar vista previa** prepara sus cambios y solicita el despliegue de `dev2`.

La vista previa incluye 34 páginas públicas de Tampico bajo `/tampico/`. Se construyen cuando `UVB_TAMPICO_PREVIEW=true` en `dev2` y quedan fuera del sitemap. Studio guarda estas ediciones en Directus para la vista previa de Astro. El portal existente de Tampico mantiene su propio despliegue.

El Studio se autentica con Directus y guarda con el token del editor. La identidad de compilación tiene acceso a la colección de publicaciones y a las imágenes. Los borradores e inscripciones se guardan en colecciones privadas. Astro copia los recursos seleccionados durante la compilación. Las correcciones publicadas pasan a la vista previa cuando Vercel completa la compilación.

## Boletín, mapa y redes

El mapa usa el editor de Neuro Diversa y guarda sus revisiones en Directus. Desde una idea, **Preparar campaña de mailing** o **Preparar en Buffer Studio** abre el borrador correspondiente. En **Conexiones**, el administrador verifica las credenciales del remitente SMTP y de la organización Buffer de UVB. Mailing registra pruebas, envíos y bajas. Buffer Studio permite crear borradores, añadir a la cola, programar y consultar el historial.

## Olivia IA

El sitio y la vista previa usan la instancia UVB de Olivia 3.6.0 del VPS de O7. En [`/inbox/`](https://studio-dev-66e2c5b8.up.railway.app/inbox/), **Olivia IA · Channel Manager** reutiliza la consola de Neuro Diversa Admin Studio (`c21953e`), con inicio de sesión de UVB Studio y la base existente de Olivia. Incluye filtros por sitio y entorno, toma de control, etiquetas, notas privadas, respuestas rápidas, archivos privados e historial. Las conversaciones sin sitio se muestran en **Conversaciones anteriores**. Los mensajes requieren consentimiento. La instancia indexa las páginas públicas a partir de `astro/dist/_studio/knowledge.json`. Después de actualizar la base de conocimiento, `services/olivia/build-knowledge.py` genera el manifiesto para la instancia UVB.

Todas las variables de escritura y las credenciales quedan en los servicios privados de Railway u O7, o en las variables sensibles de Vercel para `dev2`.
