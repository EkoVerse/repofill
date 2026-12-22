# {{ project_name }}
FROM node:24-alpine
LABEL org.opencontainers.image.description="{{ description }}"
WORKDIR /app
COPY package.json ./
COPY src ./src
EXPOSE {{ port }}
CMD ["node", "src/server.js"]
