FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=optional
COPY . .
ENV NO_TUNNEL=1 PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
