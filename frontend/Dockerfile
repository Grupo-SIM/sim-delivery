# syntax=docker/dockerfile:1.7

FROM oven/bun:1.3.12 AS deps

WORKDIR /app

COPY package.json bun.lock ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
COPY packages/sql/package.json packages/sql/package.json

RUN bun i --frozen-lockfile --linker=isolated

FROM deps AS build

WORKDIR /app

# Branding is loaded at runtime from /config.js and GET /branding, so the static web image no longer needs
# COMPANY_SLUG or DATABASE_URL at build time: one image serves every company.
ARG NODE_ENV=production
ARG VITE_CDN_URL

ENV NODE_ENV=${NODE_ENV}
ENV VITE_CDN_URL=${VITE_CDN_URL}

COPY . .
RUN bunx turbo -F frontend build

FROM ghcr.io/static-web-server/static-web-server:2 AS runtime

COPY --from=build /app/frontend/dist /public
COPY frontend/sws.toml /sws.toml

# Scratch-based static binary: no OS packages, so ~no CVEs.
ENV SERVER_ROOT=/public
ENV SERVER_PORT=5173
# SPA fallback: client-side routing handles unknown paths.
ENV SERVER_FALLBACK_PAGE=/public/index.html
# Only adds a Cache-Control override for /config.js; every other option comes from the SERVER_* variables.
ENV SERVER_CONFIG_FILE=/sws.toml

# The image has no users: any unprivileged number works, and port 5173 needs no privilege.
USER 1000:1000

EXPOSE 5173
