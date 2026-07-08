# EdgeOne Vite Adapters

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18-brightgreen)](https://nodejs.org/)
[![Vite](https://img.shields.io/badge/vite-5%20%7C%206%20%7C%207-646cff)](https://vitejs.dev/)

[English](README.md) | 简体中文

Vite 适配器，用于将 SSR 和 SPA 应用部署到 [EdgeOne Makers](https://pages.edgeone.ai/)。

## 功能特性

- 零配置部署到 EdgeOne Makers
- 自动检测和打包构建产物
- 使用 [NFT](https://github.com/vercel/nft) 进行服务端依赖追踪与打包
- 基于路由的 config.json 生成（Build Output API v3）
- 支持 pnpm monorepo
- ESM 互操作处理，兼容复杂框架依赖

## 安装

```bash
# npm
npm install -D @edgeone/vite

# pnpm
pnpm add -D @edgeone/vite

# yarn
yarn add -D @edgeone/vite
```

也提供框架专用适配器：

```bash
# React Router v7
npm install -D @edgeone/react-router

# TanStack Start
npm install -D @edgeone/tanstack-start
```

## 环境要求

- Node.js >= 18
- Vite ^5.0.0 || ^6.0.0 || ^7.0.0

## 快速开始

### 原生 Vite（SPA / SSR）

```ts
// vite.config.ts
import { defineConfig } from "vite";
import edgeoneViteAdapter from "@edgeone/vite";

export default defineConfig({
  plugins: [
    edgeoneViteAdapter({
      ssr: true, // SPA 项目设为 false
    }),
  ],
});
```

### React Router v7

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

执行 `vite build` 后，将 `.edgeone/` 输出目录部署到 EdgeOne Makers 即可。

## 包列表

| 包名 | 版本 | 说明 |
|------|------|------|
| [`@edgeone/vite-core`](packages/vite-plugin) | [![npm](https://img.shields.io/npm/v/@edgeone/vite-core)](https://www.npmjs.com/package/@edgeone/vite-core) | 核心插件：构建产物处理、打包、配置生成 |
| [`@edgeone/vite`](packages/vite-adapter) | [![npm](https://img.shields.io/npm/v/@edgeone/vite)](https://www.npmjs.com/package/@edgeone/vite) | 原生 Vite 适配器（SPA/SSR/Vike） |
| [`@edgeone/react-router`](packages/vite-adapter-react-router) | [![npm](https://img.shields.io/npm/v/@edgeone/react-router)](https://www.npmjs.com/package/@edgeone/react-router) | React Router v7 适配器 |
| [`@edgeone/tanstack-start`](packages/vite-adapter-tanstack-start) | [![npm](https://img.shields.io/npm/v/@edgeone/tanstack-start)](https://www.npmjs.com/package/@edgeone/tanstack-start) | TanStack Start 适配器 |

## 本地开发

本仓库是 [pnpm](https://pnpm.io/) workspace，本地开发**不支持 npm 和 yarn**（`preinstall` 钩子会直接拒绝）。

```bash
# 安装依赖（需使用 pnpm；Node.js >= 18，推荐 20）
pnpm install

# 构建所有包
pnpm build

# 清理构建产物
pnpm run clean
```

## 贡献

欢迎贡献代码！请提交 [GitHub Issue](https://github.com/TencentEdgeOne/vite-adapter/issues) 或发送 Pull Request。

## 链接

- [产品文档](https://pages.edgeone.ai/document/product-introduction)
- [Discord 社区](https://discord.com/invite/KpdcJ8xbq6)
- [问题反馈](https://github.com/TencentEdgeOne/vite-adapter/issues)

## License

[MIT](LICENSE)
