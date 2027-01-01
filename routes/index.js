const fs = require('node:fs');
const path = require('node:path');

function routePath(name) {
  return fs.existsSync(path.join(__dirname, `${name}.ts`))
    ? `./${name}.ts`
    : `./${name}`;
}

const routePlugins = [
  require(routePath('check')),
  require(routePath('cluster')),
  require(routePath('dashboard')),
  require(routePath('ocds')),
  require(routePath('riders')),
  require(routePath('rides')),
  require(routePath('reference')),
  require(routePath('segments')),
  require(routePath('strava')),
  require(routePath('user')),
  require(routePath('gear')),
  require(routePath('rider-job-events')),
];

function registerRoutes(fastify) {
  for (const routePlugin of routePlugins) {
    fastify.register(routePlugin);
  }
}

module.exports = registerRoutes;
