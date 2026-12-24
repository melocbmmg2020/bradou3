FROM node:22-alpine
# espeak-ng: voz em português gerada no servidor (som da notificação no iOS)
RUN apk add --no-cache espeak-ng
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=optional --omit=dev --no-audit --no-fund
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY assets ./assets
# PUBLIC_URL=https://seu-dominio  (obrigatório para o áudio falado no iOS)
ENV PORT=8080 DATA=/dados/db.json
VOLUME /dados
EXPOSE 8080
USER node
CMD ["node", "src/index.js"]
