import type { FastifyInstance } from 'fastify';

const fs = require('node:fs');
const path = require('node:path');

function routeModule(name: string) {
  return require(fs.existsSync(path.join(__dirname, `${name}.ts`))
    ? `./${name}.ts`
    : `./${name}`);
}



const plugins = [
  routeModule('ride-lists'),
  routeModule('ride-detail'),
  routeModule('ride-mutations'),
  routeModule('ride-calculations'),
];

async function ridesRoutes(fastify: FastifyInstance) {
  for (const plugin of plugins) {
    await fastify.register(plugin);
  }
}

module.exports = ridesRoutes;
