import type { FastifyInstance } from 'fastify';

const fs = require('node:fs');
const path = require('node:path');

function routeModule(name: string) {
  return require(fs.existsSync(path.join(__dirname, `${name}.ts`))
    ? `./${name}.ts`
    : `./${name}`);
}



const plugins = [
  routeModule('user-weight'),
  routeModule('user-tags'),
  routeModule('user-training'),
  routeModule('user-settings'),
];

async function userRoutes(fastify: FastifyInstance) {
  for (const plugin of plugins) {
    await fastify.register(plugin);
  }
}

module.exports = userRoutes;
