FROM node:24-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY index.js ./
COPY src ./src
COPY openapi ./openapi
COPY migrations ./migrations
COPY scripts ./scripts

USER node

EXPOSE 3000

# Apply pending migrations, then start the server
CMD ["sh", "-c", "npm run migrate && exec node index.js"]
