FROM golang:1.26-alpine AS build
WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/siatka-server ./cmd/siatka-server

FROM alpine:3.20
RUN adduser -D -u 10001 siatka && mkdir /data && chown siatka /data
USER siatka
COPY --from=build /out/siatka-server /usr/local/bin/siatka-server
ENV SIATKA_ADDR=:8080 SIATKA_DB=/data/siatka.db
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=2s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
ENTRYPOINT ["siatka-server"]
