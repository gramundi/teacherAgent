FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && apt-get clean

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
    && test -d node_modules/@microsoft/copilot-sdk-linux-x64 \
    && mkdir .copilot-runtime \
    && chown node:node .copilot-runtime

COPY server.js ./
COPY ui/ ./ui/

USER node
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "server.js"]
