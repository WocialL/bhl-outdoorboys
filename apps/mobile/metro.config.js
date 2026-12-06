const { getDefaultConfig } = require('expo/metro-config');
const fs = require('fs');
const path = require('path');

// @hextrop/core is a TypeScript package linked from outside this folder (file: dependency). Resolve its real
// location through the node_modules link, so this works both in the repo and in the Windows short-path build copy.
const core = fs.realpathSync(path.resolve(__dirname, 'node_modules/@hextrop/core'));
const config = getDefaultConfig(__dirname);
config.watchFolders = [core];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];
module.exports = config;
