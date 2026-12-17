FROM node:24-alpine AS build
WORKDIR /app
COPY mindmap/ mindmap/
RUN npm ci --prefix mindmap && npm --prefix mindmap run build

FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.mjs content.mjs directus.mjs marketing.mjs mailing.mjs mailing-buffer.mjs ./
COPY public/ public/
COPY --from=build /app/public/mindmap.js /app/public/mindmap.css ./public/
COPY --from=build /app/public/channel-manager.js /app/public/channel-manager.css ./public/
COPY --from=build /app/public/mailing.js /app/public/mailing.css ./public/
USER node
CMD ["node", "server.mjs"]
