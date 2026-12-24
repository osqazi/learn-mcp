// Vite can import any text file as a string with the ?raw suffix. The eval test
// uses this to read the policy files and the question set without a database.
declare module "*?raw" {
  const content: string;
  export default content;
}

declare module "*.md" {
  const content: string;
  export default content;
}