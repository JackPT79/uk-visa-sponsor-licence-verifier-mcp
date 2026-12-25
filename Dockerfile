FROM node:24-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
CMD ["node", "src/stdio.js"]
