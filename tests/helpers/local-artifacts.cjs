const { isAbsolute, join, relative, resolve, sep } = require("node:path");

const studioFlowRoot = resolve(__dirname, "../..");
const artifactRoot = join(studioFlowRoot, "tmp");

/** @param {...string} segments */
function artifactPath(...segments) {
  return join(artifactRoot, ...segments);
}

/** @param {string} path */
function resolveArtifactDirectory(path) {
  const directory = resolve(studioFlowRoot, path);
  const fromRoot = relative(artifactRoot, directory);
  if (!fromRoot || fromRoot === ".." || fromRoot.startsWith(".." + sep) || isAbsolute(fromRoot)) {
    throw new Error("StudioFlow artifact directories belong inside the project tmp/");
  }
  return directory;
}

/** @param {string} suite */
function playwrightOutputDir(suite) {
  process.env.PLAYWRIGHT_HTML_OUTPUT_DIR ??= artifactPath("playwright", "html-report");
  process.env.PLAYWRIGHT_BLOB_OUTPUT_DIR ??= artifactPath("playwright", "blob-report");
  return artifactPath("playwright", suite);
}

exports.studioFlowRoot = studioFlowRoot;
exports.artifactRoot = artifactRoot;
exports.artifactPath = artifactPath;
exports.resolveArtifactDirectory = resolveArtifactDirectory;
exports.playwrightOutputDir = playwrightOutputDir;
