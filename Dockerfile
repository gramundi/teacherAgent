FROM node:22-bookworm-slim AS node-dependencies

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
    && test -d node_modules/@microsoft/copilot-sdk-linux-x64

FROM python:3.12-slim-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates libstdc++6 \
    && apt-get clean

WORKDIR /app

COPY fetch-requirements.txt ./
RUN python -m venv .venv \
    && .venv/bin/pip install --no-cache-dir --require-hashes -r fetch-requirements.txt \
    && useradd --create-home app \
    && mkdir .copilot-runtime \
    && chown app:app .copilot-runtime

COPY --from=node-dependencies /usr/local/bin/node /usr/local/bin/node
COPY --from=node-dependencies /app/node_modules ./node_modules
COPY package.json ./

COPY server.js ./
COPY fetch-server.js ./
COPY lesson-store.js ./
COPY ui/ ./ui/
COPY .github/copilot-instructions.md ./.github/copilot-instructions.md
COPY .github/skills/lesson-producers/SKILL.md ./.github/skills/lesson-producers/SKILL.md
COPY .github/skills/lesson-producers/assets/lesson-template.md ./.github/skills/lesson-producers/assets/lesson-template.md

USER app
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "server.js"]
