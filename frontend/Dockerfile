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

FROM nginx:stable-alpine AS runtime

COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html

# config.js is replaced per deployment (bind mount / ConfigMap); it must always revalidate.
# HTTP config keeps SPA navigation separate from missing static assets.

EXPOSE 5173
