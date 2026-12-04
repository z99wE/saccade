FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY public ./public
COPY scripts ./scripts
COPY src ./src
COPY tests ./tests

CMD ["sh", "-c", "npm test && node scripts/validate-gate.mjs"]
