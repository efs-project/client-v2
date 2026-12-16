// Vite's `?url` imports (pdf-sources.ts): the module's default export is the URL of the file,
// emitted unchanged as a hashed asset.
declare module '*?url' {
  const url: string;
  export default url;
}
