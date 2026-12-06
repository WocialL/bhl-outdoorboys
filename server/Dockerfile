FROM golang:1.26-alpine AS build
WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/hextrop-server ./cmd/hextrop-server

FROM alpine:3.20
RUN adduser -D -u 10001 hextrop && mkdir /data && chown hextrop /data
USER hextrop
COPY --from=build /out/hextrop-server /usr/local/bin/hextrop-server
ENV HEXTROP_ADDR=:8080 HEXTROP_DB=/data/hextrop.db
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=2s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
ENTRYPOINT ["hextrop-server"]
