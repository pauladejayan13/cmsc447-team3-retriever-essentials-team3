# Dockerfile for the React dev server.  docker-compose builds this automatically.
# (Docker only allows comments on their own line, not at the end of an instruction.)
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
# Install React, Vite, Recharts...
RUN npm install
COPY . .
# Starts Vite on port 5173 with hot reload.
CMD ["npm", "run", "dev"]
