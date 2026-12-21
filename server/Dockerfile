# Stage 1: Build Go Scheduler Server & Native Autolang CGO Executor on Linux AMD64
FROM golang:1.25-trixie AS builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    g++ \
    libc6-dev \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download

COPY . .

# Build HTTP Scheduler Server (can also be built at root with `go build -o app .`)
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
    go build -tags netgo -ldflags="-s -w" -o /out/scheduler-server ./cmd/server

# Build Native Autolang CGO Executor subprocess
RUN CGO_ENABLED=1 GOOS=linux GOARCH=amd64 \
    go build -ldflags="-s -w" -o /out/autolang-executor ./cmd/executor

# Stage 2: Minimal runtime image
FROM debian:trixie-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    libstdc++6 \
    tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --shell /usr/sbin/nologin scheduler

WORKDIR /app
COPY --from=builder /out/scheduler-server /app/scheduler-server
COPY --from=builder /out/autolang-executor /app/bin/autolang-executor
COPY --from=builder /src/migrations /app/migrations
COPY --from=builder /src/openapi.json /app/openapi.json

RUN chown -R scheduler:scheduler /app
USER scheduler

ENV PORT=8787 \
    SCHEDULER_EXECUTOR_PATH=/app/bin/autolang-executor \
    SCHEDULER_WORKERS=3 \
    SCHEDULER_MAX_WORKERS=4 \
    SCHEDULER_STORE=postgres

EXPOSE 8787

CMD ["/app/scheduler-server"]
