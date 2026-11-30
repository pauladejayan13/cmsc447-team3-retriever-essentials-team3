# Dockerfile for the React dev server.  docker-compose builds this automatically.
# (Docker only allows comments on their own line, not at the end of an instruction.)
# Vite 8 requires Node ^20.19.0 || >=22.12.0; "22-alpine" floats to the latest
# 22.x minor so this always satisfies the minimum on a fresh pull.
FROM node:22-alpine
WORKDIR /app
COPY package.json ./
# Install React, Vite, Recharts...
RUN npm install
COPY . .
# Starts Vite on port 5173 with hot reload.
CMD ["npm", "run", "dev"]
