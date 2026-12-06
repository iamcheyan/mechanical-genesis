# Mechanical Genesis — 机械生命

A procedural Three.js short film: a brass-and-steel machine seed unfolds into a miniature living ecosystem. The scene is generated and animated in the browser; this repository contains the source and builds a small static website, rather than storing a pre-rendered 130 MB movie.

## Run locally

```sh
npm ci
npm run dev
```

Create a production build with `npm run build`.

## GitHub Pages

Pushes to `main` build `dist/` and publish it through GitHub Pages. The site uses relative asset URLs so it works on the repository URL and on a custom domain.

## 中文

这是一个在浏览器中实时生成和播放的 Three.js 程序化短片，不是一个 130 MB 的预渲染视频文件。公开仓库保存源码；GitHub Actions 会构建轻量的静态网页并发布到 GitHub Pages。
