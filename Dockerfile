# Build the same npm distribution used by Linux installations.
FROM node:22.22.0-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY package.json package-lock.json ./
COPY frontend/package.json frontend/package-lock.json frontend/
COPY runtime/package.json runtime/package-lock.json runtime/
RUN npm run setup
COPY bin/ bin/
COPY scripts/ scripts/
COPY server/ server/
COPY frontend/ frontend/
COPY runtime/ runtime/
COPY docs/npm-distribution.md docs/docker-distribution.md docs/
COPY README.md LICENSE tsconfig.json ./
RUN npm run build:npm && mkdir /package && npm pack --ignore-scripts --pack-destination /package
RUN npm install --prefix /opt/orgsdk --omit=dev --no-audit --no-fund /package/orgsdk-cli-*.tgz

FROM node:22.22.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tini && rm -rf /var/lib/apt/lists/*
RUN groupadd --gid 10001 orgsdk && useradd --system --uid 10001 --gid 10001 --home /var/lib/orgsdk orgsdk && mkdir -p /var/lib/orgsdk && chown orgsdk:orgsdk /var/lib/orgsdk
COPY --from=build /opt/orgsdk /opt/orgsdk
# Preserve the operator backup/restore scripts' existing command path.
RUN ln -s /opt/orgsdk/node_modules/.bin/orgsdk /usr/local/bin/orgsdk
USER orgsdk
ENV HOST=0.0.0.0 PORT=8080 ORGSDK_DATA_DIR=/var/lib/orgsdk
VOLUME ["/var/lib/orgsdk"]
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s CMD ["/opt/orgsdk/node_modules/.bin/orgsdk", "healthcheck"]
ENTRYPOINT ["/usr/bin/tini", "--", "/opt/orgsdk/node_modules/.bin/orgsdk"]
CMD ["start", "--mode", "host"]
