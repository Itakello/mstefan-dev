const localizedPaths = ["/en", "/en/about", "/it", "/it/about"];

export default {
  siteUrl: "https://www.mstefan.dev",
  generateRobotsTxt: true,
  outDir: "./public",
  transform: async () => null,
  additionalPaths: async () => localizedPaths.map((loc) => ({ loc })),
};
