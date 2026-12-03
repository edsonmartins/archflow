/// <reference types="vite/client" />

declare module '*.css' {
  const content: string
  export default content
}

declare module '*.svg' {
  const content: string
  export default content
}

/** Versão e commit do build, definidos pelo vite.config.ts (ausentes nos testes). */
declare const __ARCHFLOW_BUILD__: { version: string; revision: string } | undefined
