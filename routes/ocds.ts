import type { FastifyInstance } from 'fastify';

const fs = require('node:fs');
const path = require('node:path');

function routeModule(name: string) {
  return require(fs.existsSync(path.join(__dirname, `${name}.ts`))
    ? `./${name}.ts`
    : `./${name}`);
}



const plugins = [
  routeModule('ocd-aggregates'),
  routeModule('ocd-achievements'),
  routeModule('ocd-maintenance'),
];

async function ocdRoutes(fastify: FastifyInstance) {
  for (const plugin of plugins) {
    await fastify.register(plugin);
  }
}

module.exports = ocdRoutes;
