const fs = require('node:fs');
const path = require('node:path');

module.exports = function requireService(name) {
  const typescriptPath = path.join(__dirname, `${name}.ts`);
  return require(fs.existsSync(typescriptPath)
    ? typescriptPath
    : path.join(__dirname, name));
};
