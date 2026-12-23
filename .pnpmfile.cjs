/**
 * better-auth names every tool it can work with as an optional peer, and pnpm links each one that is found anywhere
 * in this workspace. That would put test and build tools into the server's installation. It needs only these two.
 */
const NEEDED = new Set(['drizzle-orm', 'pg']);

module.exports = {
  hooks: {
    readPackage(pkg) {
      if (pkg.name !== 'better-auth') return pkg;
      for (const name of Object.keys(pkg.peerDependencies ?? {})) {
        if (NEEDED.has(name)) continue;
        delete pkg.peerDependencies[name];
        delete pkg.peerDependenciesMeta?.[name];
      }
      return pkg;
    },
  },
};
