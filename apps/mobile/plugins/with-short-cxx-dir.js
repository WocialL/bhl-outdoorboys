// Windows only: Android's CMake/ninja fail on paths over 260 characters (MAX_PATH). The app module's
// C++ codegen nests deep paths under android/app/.cxx, so when HEXTROP_CXX_DIR is set (scripts/android.mjs
// does it on Windows) the staging directory moves to that short folder. No effect on macOS/Linux/EAS.
const { withAppBuildGradle } = require('expo/config-plugins');

module.exports = function withShortCxxDir(config) {
  const dir = process.env.HEXTROP_CXX_DIR;
  if (!dir) return config;
  return withAppBuildGradle(config, (cfg) => {
    if (!cfg.modResults.contents.includes('buildStagingDirectory')) {
      const line = `    externalNativeBuild { cmake { buildStagingDirectory = file("${dir.replace(/\\/g, '/')}") } }`;
      cfg.modResults.contents = cfg.modResults.contents.replace(/\nandroid \{\n/, (m) => `${m}${line}\n`);
    }
    return cfg;
  });
};
