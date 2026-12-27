const fs = require('node:fs');
const path = require('node:path');

module.exports = function requireRepository(name) {
  const typescriptPath = path.join(__dirname, 'repositories', `${name}.ts`);
  return require(fs.existsSync(typescriptPath)
    ? typescriptPath
    : path.join(__dirname, 'repositories', name));
};
