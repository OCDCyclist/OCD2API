const fs = require('node:fs');
const path = require('node:path');

const gearRoutePath = fs.existsSync(path.join(__dirname, 'gear.ts'))
  ? './gear.ts'
  : './gear';
const ridersRoutePath = fs.existsSync(path.join(__dirname, 'riders.ts'))
  ? './riders.ts'
  : './riders';
const clusterRoutePath = fs.existsSync(path.join(__dirname, 'cluster.ts'))
  ? './cluster.ts'
  : './cluster';

const routePlugins = [
  require('./check'),
  require(clusterRoutePath),
  require('./dashboard'),
  require('./ocds'),
  require(ridersRoutePath),
  require('./rides'),
  require('./reference'),
  require('./segments'),
  require('./strava'),
  require('./user'),
  require(gearRoutePath),
];

function registerRoutes(fastify) {
  for (const routePlugin of routePlugins) {
    fastify.register(routePlugin);
  }
}

module.exports = registerRoutes;
