# EdgeOne Vite Adapters

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18-brightgreen)](https://nodejs.org/)
[![Vite](https://img.shields.io/badge/vite-5%20%7C%206%20%7C%207-646cff)](https://vitejs.dev/)

English | [简体中文](README.zh-CN.md)

Vite adapters for deploying SSR and SPA applications to [EdgeOne Makers](https://pages.edgeone.ai/).

## Features

- Zero-config deployment to EdgeOne Makers
- Automatic build artifact detection and bundling
- Server code bundling with [NFT](https://github.com/vercel/nft) dependency tracing
- Route-aware config.json generation (Build Output API v3)
- pnpm monorepo support
- ESM interop handling for complex framework dependencies

## Installation

```bash
# npm
npm install -D @edgeone/vite

# pnpm
pnpm add -D @edgeone/vite

# yarn
yarn add -D @edgeone/vite
```

Framework-specific adapters are also available:

```bash
# React Router v7 / v8
npm install -D @edgeone/react-router

# TanStack Start
npm install -D @edgeone/tanstack-start
```

## Prerequisites

- Node.js >= 18
- Vite ^5.0.0 || ^6.0.0 || ^7.0.0 (`@edgeone/react-router` also supports ^8.0.0)
- React Router v8 projects need Node.js >= 22.22, React >= 19.2.7 and Vite 7+ (React Router's own requirements); select a Node.js 22+ runtime for the deployed functions

## Quick Start

### Native Vite (SPA / SSR)

```ts
// vite.config.ts
import { defineConfig } from "vite";
import edgeoneViteAdapter from "@edgeone/vite";

export default defineConfig({
  plugins: [
    edgeoneViteAdapter({
      ssr: true, // set to false for SPA-only
    }),
  ],
});
```

### React Router v7 / v8

```ts
// vite.config.ts
import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";
import edgeoneReactRouterAdapter from "@edgeone/react-router";

export default defineConfig({
  plugins: [
    reactRouter(),
    edgeoneReactRouterAdapter(),
  ],
});
```

Keep `edgeoneReactRouterAdapter()` after `reactRouter()`: with React Router v8, prerendering runs at the end of the app build, and the adapter picks up the prerendered files only when it runs after React Router's plugins.

### TanStack Start

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { TanStackStart } from "@tanstack/react-start/plugin/vite";
import edgeoneTanStackStartAdapter from "@edgeone/tanstack-start";

export default defineConfig({
  plugins: [
    TanStackStart(),
    edgeoneTanStackStartAdapter(),
  ],
});
```

After building (`vite build`), deploy the `.edgeone/` output directory to EdgeOne Makers.

## Packages

| Package | Version | Description |
|---------|---------|-------------|
| [`@edgeone/vite-core`](packages/vite-plugin) | [![npm](https://img.shields.io/npm/v/@edgeone/vite-core)](https://www.npmjs.com/package/@edgeone/vite-core) | Core plugin: build artifact handling, bundling, config generation |
| [`@edgeone/vite`](packages/vite-adapter) | [![npm](https://img.shields.io/npm/v/@edgeone/vite)](https://www.npmjs.com/package/@edgeone/vite) | Base adapter for native Vite (SPA/SSR/Vike) |
| [`@edgeone/react-router`](packages/vite-adapter-react-router) | [![npm](https://img.shields.io/npm/v/@edgeone/react-router)](https://www.npmjs.com/package/@edgeone/react-router) | React Router v7 / v8 adapter |
| [`@edgeone/tanstack-start`](packages/vite-adapter-tanstack-start) | [![npm](https://img.shields.io/npm/v/@edgeone/tanstack-start)](https://www.npmjs.com/package/@edgeone/tanstack-start) | TanStack Start adapter |

## Development

This repository is a [pnpm](https://pnpm.io/) workspace. **npm and yarn are not supported** for local development (a `preinstall` guard will reject them).

```bash
# Install dependencies (requires pnpm; Node.js >= 18, recommended 20)
pnpm install

# Build all packages
pnpm build

# Clean build artifacts
pnpm run clean
```

## Contributing

Contributions are welcome! Please open a [GitHub Issue](https://github.com/TencentEdgeOne/vite-adapter/issues) or submit a Pull Request.

## Links

- [Documentation](https://pages.edgeone.ai/document/product-introduction)
- [Discord Community](https://discord.com/invite/KpdcJ8xbq6)
- [Report an Issue](https://github.com/TencentEdgeOne/vite-adapter/issues)

## License

[MIT](LICENSE)
