const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

// @siatka/core is a TypeScript workspace package outside this folder: let Metro watch and resolve it.
const root = path.resolve(__dirname, '../..');
const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(root, 'packages/core')];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules'), path.resolve(root, 'node_modules')];
module.exports = config;
