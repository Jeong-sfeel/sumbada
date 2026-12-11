# 썸바다 — 컨테이너 배포용 (Render·Railway·Fly.io·VPS)
# data/ uploads/ backups/ 는 반드시 영구 디스크(볼륨)에 연결하세요. 연결하지 않으면 재시작할 때 데이터가 사라집니다.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public
COPY scripts ./scripts
COPY docs ./docs
COPY .env.example ./
RUN mkdir -p data uploads/media uploads/profile backups
VOLUME ["/app/data", "/app/uploads", "/app/backups"]
EXPOSE 3000
CMD ["node", "server/index.js"]
