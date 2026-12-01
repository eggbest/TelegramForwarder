# Stage 1: Build React Web Management Panel
FROM node:20-alpine AS web-builder
WORKDIR /web-ui
COPY web-ui/package*.json ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY web-ui/ ./
RUN npm run build

# Stage 2: Python runtime
FROM python:3.11-slim

WORKDIR /app

ENV DOCKER_LOG_MAX_SIZE=10m
ENV DOCKER_LOG_MAX_FILE=3

RUN apt-get update && apt-get install -y \
    tzdata \
    && ln -fs /usr/share/zoneinfo/Asia/Shanghai /etc/localtime \
    && dpkg-reconfigure -f noninteractive tzdata \
    && apt-get install -y \
    gcc \
    python3-dev \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

RUN mkdir -p /app/temp

COPY . .
COPY --from=web-builder /web/dist /app/web/dist

ENV PYTHONUNBUFFERED=1
EXPOSE 8000

CMD ["python", "main.py"]
