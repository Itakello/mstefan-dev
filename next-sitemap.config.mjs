const localizedPaths = ["/en", "/en/about", "/en/activity", "/it", "/it/about", "/it/activity"];

export default {
  siteUrl: "https://www.mstefan.dev",
  generateRobotsTxt: true,
  outDir: "./public",
  transform: async () => null,
  additionalPaths: async () => localizedPaths.map((loc) => ({ loc })),
};
